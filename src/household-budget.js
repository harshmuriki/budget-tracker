// Read-time reconciliation between the explicit household ledger and isolated
// personal databases. Never copy another person's underlying bank transaction.
import { all, first, NOT_REFUNDED, NOT_EXCLUDED, COUNT_DATE } from './db.js';
import { CATEGORIES, NON_SPEND } from './categories.js';
import { createExpense, ensureHouseholdSchema, householdView } from './household.js';
import { personalEnvironments, assertDatabaseOwner } from './tenancy.js';

const error = (status, message) => Object.assign(new Error(message), { status });
const normalize = email => String(email || '').trim().toLowerCase();

// Only ordinary posted, visible, unsplit spending can be shared. Treat a source
// that later changes, disappears, is refunded, split, or excluded as invalid.
async function source(db, id) {
  const t = await first(db, `SELECT t.id,t.amount,t.category,${COUNT_DATE} AS date,
    t.pending,t.split_of,t.is_split,t.payback_of,t.paid_for,t.shared_entry,
    a.hidden,a.type,(${NOT_REFUNDED}) AS not_refunded,(${NOT_EXCLUDED}) AS included
    FROM transactions t JOIN accounts a ON a.account_id=t.account_id WHERE t.id=?`, id);
  if (!t || t.pending || t.split_of || t.is_split || t.payback_of || t.paid_for || t.shared_entry || t.hidden ||
      !['depository', 'credit'].includes(t.type) || !t.not_refunded || !t.included ||
      !CATEGORIES.includes(t.category) || NON_SPEND.includes(t.category) || !(t.amount > 0)) return null;
  const amountCents = Math.round(t.amount * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 100000000 || Math.abs(t.amount * 100 - amountCents) > 0.00001) return null;
  return { date: t.date, category: t.category, amountCents };
}

/** Create a ledger expense for a transaction owned by the verified caller.
 * Category, budget date and amount are always taken from the private database;
 * the caller chooses only the explicitly shared description and split.
 */
export async function shareTransaction(env, body) {
  const actor = normalize(env.USER_EMAIL);
  if (!actor) throw error(403, 'A verified account is required');
  const id = typeof body?.sourceTransactionId === 'string' ? body.sourceTransactionId.trim() : '';
  if (!id || id.length > 200) throw error(400, 'Choose a transaction to share');
  await assertDatabaseOwner(env);
  const current = await source(env.DB, id);
  if (!current) throw error(400, 'Choose an eligible posted spending transaction');
  return createExpense(env.HOUSEHOLD_DB, actor, { ...current, description: body.description, shares: body.shares, sourceTransactionId: id });
}

// The ledger is reconciled against the payer's private database without returning
// any transaction details to the other member. Stale entries remain visible for
// the payer to remove, but do not contribute to the household balance.
export async function householdViewForEnv(env) {
  const actor = normalize(env.USER_EMAIL);
  if (!actor) throw error(403, 'A verified account is required');
  const view = await householdView(env.HOUSEHOLD_DB, actor);
  if (!view.household) return { ...view, balanceCents: 0 };
  const rows = await all(env.HOUSEHOLD_DB, 'SELECT id,payer,date,category,amount_cents AS amountCents,source_transaction_id AS sourceTransactionId FROM household_expenses WHERE household_id=?', view.household.id);
  const people = personalEnvironments({ ...env, DB: env.ORIGINAL_OWNER_DB || env.DB });
  const byEmail = new Map(people.map(person => [normalize(person.USER_EMAIL), person]));
  const checked = new Map(), active = new Map();
  for (const row of rows) {
    if (!row.sourceTransactionId) { active.set(row.id, true); continue; }
    const payer = byEmail.get(normalize(row.payer));
    if (!payer) throw error(503, 'A household member’s budget data is unavailable');
    if (!checked.has(payer.USER_EMAIL)) checked.set(payer.USER_EMAIL, assertDatabaseOwner(payer));
    await checked.get(payer.USER_EMAIL);
    const current = await source(payer.DB, row.sourceTransactionId);
    active.set(row.id, !!current && current.date === row.date && current.category === row.category && current.amountCents === row.amountCents);
  }
  let balanceCents = 0;
  for (const expense of view.expenses) {
    expense.active = active.get(expense.id) === true;
    if (!expense.active) continue;
    for (const share of expense.shares) {
      if (normalize(share.email) === normalize(expense.payer)) continue;
      if (normalize(expense.payer) === actor) balanceCents += share.amountCents;
      if (normalize(share.email) === actor) balanceCents -= share.amountCents;
    }
  }
  for (const settlement of view.settlements) {
    if (normalize(settlement.payer) === actor) balanceCents += settlement.amountCents;
    if (normalize(settlement.recipient) === actor) balanceCents -= settlement.amountCents;
  }
  return { ...view, balanceCents };
}

/** Current signed adjustments, in cents, for the verified user's budget.
 * Apply to private spending grouped by date/category. A source transaction's
 * original amount already appears for its payer, so their adjustment is their
 * share minus its total; each other member's adjustment is their share.
 * Caller must not expose the internal source identifiers or payer lookup.
 */
export async function householdBudgetAdjustments(env, fromDate, toDate) {
  const actor = normalize(env.USER_EMAIL);
  if (!actor || !env.HOUSEHOLD_DB) return [];
  await ensureHouseholdSchema(env.HOUSEHOLD_DB);
  const entries = await all(env.HOUSEHOLD_DB, `SELECT e.id,e.payer,e.date,e.category,e.amount_cents AS amountCents,
      e.source_transaction_id AS sourceTransactionId,s.amount_cents AS shareCents
    FROM household_expenses e JOIN household_shares s ON s.expense_id=e.id
    JOIN household_members m ON m.household_id=e.household_id AND m.email=s.email
    WHERE s.email=? AND e.date>=? AND e.date<=?`, actor, fromDate, toDate);
  const people = personalEnvironments({ ...env, DB: env.ORIGINAL_OWNER_DB || env.DB });
  const byEmail = new Map(people.map(person => [normalize(person.USER_EMAIL), person]));
  const ownership = new Map();
  const adjustments = [];
  for (const entry of entries) {
    // Manual entries have no private source and both participants count their share.
    if (entry.sourceTransactionId) {
      const payer = byEmail.get(normalize(entry.payer));
      // Fail closed rather than silently produce an inaccurate budget if a payer
      // database is no longer configured or cannot be read.
      if (!payer) throw error(503, 'A household member’s budget data is unavailable');
      if (!ownership.has(payer.USER_EMAIL)) ownership.set(payer.USER_EMAIL, assertDatabaseOwner(payer));
      await ownership.get(payer.USER_EMAIL);
      const current = await source(payer.DB, entry.sourceTransactionId);
      if (!current || current.date !== entry.date || current.category !== entry.category || current.amountCents !== entry.amountCents) continue;
    }
    const amountCents = entry.sourceTransactionId && normalize(entry.payer) === actor
      ? entry.shareCents - entry.amountCents : entry.shareCents;
    if (amountCents) adjustments.push({ date: entry.date, category: entry.category, amountCents });
  }
  return adjustments;
}
