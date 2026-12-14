// Splitting one charge across categories (Costco: $100 Groceries + $50 Home). Each piece is its own row in
// transactions (id `<parent>~s1`, `~s2`…, split_of = the parent) with its own category and amount, and the
// same date, account, name, merchant, budget month and label as the parent. What the pieces you enter don't
// cover is the piece `~s0`, kept in the parent's own category. The parent stays as Plaid sent it (is_split=1)
// and drops out of Activity and every total (NOT_REFUNDED in db.js), so totals count the pieces instead.
import { all, first } from './db.js';
import { CATEGORIES, NON_SPEND } from './categories.js';

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
export const pieceId = (parent, n) => `${parent}~s${n}`;
export const pieceNo = (id) => Number(id.slice(id.lastIndexOf('~s') + 2));
export const isRest = (p) => p.id === pieceId(p.split_of, 0);
const toCents = (n) => Math.round(Math.abs(n) * 100);

/**
 * The pieces for a total (in cents, always positive): entered = [{ category, cents } | { category, pct }].
 * A percent piece is that share of the total, to the cent. Returns { pieces: [{ category, cents, pct }], rest }
 * where rest is what's left for the parent's category (0 = nothing left). Throws a 400 when it can't work.
 */
export function planSplit(total, entered) {
  if (!(total > 0)) throw bad('There is nothing to split');
  if (!Array.isArray(entered) || !entered.length) throw bad('Add a piece');
  if (entered.length > 20) throw bad('Keep it to 20 pieces');
  const pieces = entered.map((p) => {
    if (!p || typeof p !== 'object' || !CATEGORIES.includes(p.category)) throw bad('Pick a category for each piece');
    if (p.pct != null) {
      const pct = Number(p.pct);
      if (!Number.isFinite(pct) || pct <= 0) throw bad('A piece must be more than 0%');
      if (pct >= 100) throw bad('A piece must be less than 100%');
      const cents = Math.round(total * pct / 100);
      if (cents <= 0) throw bad(`${pct}% of the total is less than a cent`);
      return { category: p.category, cents, pct };
    }
    const cents = Number.isFinite(p.cents) ? Math.round(p.cents) : NaN;
    if (!(cents > 0)) throw bad('A piece must be more than $0');
    return { category: p.category, cents, pct: null };
  });
  let rest = total - pieces.reduce((s, p) => s + p.cents, 0);
  // each percent piece is rounded to the cent on its own, so 50% + 50% of $58.57 comes to $58.58 and 33.333% x3
  // of $616.64 leaves $0.02: up to a cent per percent piece over or under is rounding, and the last percent
  // piece takes it, so the pieces add up to the total with nothing left over. The editor does the same (app.js).
  const pcts = pieces.filter((p) => p.pct != null);
  const last = pcts[pcts.length - 1];
  if (rest && Math.abs(rest) <= pcts.length && last.cents + rest > 0 && (rest < 0 || pieces.length > 1)) { last.cents += rest; rest = 0; }
  if (rest < 0) throw bad('The pieces add up to more than the total');
  if (pieces.length + (rest > 0 ? 1 : 0) < 2) throw bad('Split it into at least 2 pieces');
  return { pieces, rest };
}

// A body's pieces ({ category, amount } in dollars, or { category, pct }) in planSplit's shape
export function enteredFrom(body) {
  const list = body && Array.isArray(body.pieces) ? body.pieces : null;
  if (!list) throw bad('pieces is required');
  return list.map((p) => {
    if (!p || typeof p !== 'object') throw bad('Each piece needs a category and an amount or percent');
    if (p.pct != null && p.pct !== '') return { category: p.category, pct: Number(p.pct) };
    const amount = Number(p.amount);
    if (p.amount == null || p.amount === '' || !Number.isFinite(amount)) throw bad('Each piece needs an amount or a percent');
    return { category: p.category, cents: Math.round(amount * 100) };
  });
}

// The parent of a transaction or piece, with what splitting needs; 404 if neither
export async function splitParent(db, id) {
  const t = await first(db, 'SELECT id, split_of FROM transactions WHERE id = ?', id);
  if (!t) throw Object.assign(new Error('Not found'), { status: 404 });
  return first(db, `SELECT id, date, amount, category, is_split, payback_of, paid_for, refund_of, funds, shared_entry,
    EXISTS (SELECT 1 FROM transactions r WHERE r.refund_of = transactions.id) AS refunded
    FROM transactions WHERE id = ?`, t.split_of || t.id);
}

// A new piece row, copying what it shares with its parent
const insertPiece = (db, parentId, n, category, amount, pct) => db.prepare(
  `INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category, plaid_category, plaid_detailed,
     pending, logo, user_category, created_at, budget_date, label_id, label_manual, split_of, split_pct)
   SELECT ?, account_id, item_id, date, name, merchant, ?, ?, plaid_category, plaid_detailed,
     pending, logo, 1, created_at, budget_date, label_id, label_manual, id, ? FROM transactions WHERE id = ?`,
).bind(pieceId(parentId, n), amount, category, pct, parentId);

/**
 * Statements that split a parent into the planned pieces, replacing any it had. Zelles linked to the parent or
 * to an old piece stay linked to a piece in the same category when there is one (else the rest, else the first).
 * Run paybackStatements after them, so those Zelles take their new piece's category.
 */
export async function splitStatements(db, parent, plan) {
  const sign = parent.amount < 0 ? -1 : 1;
  const rows = plan.pieces.map((p, i) => ({ id: pieceId(parent.id, i + 1), category: p.category, cents: p.cents, pct: p.pct }));
  if (plan.rest > 0) rows.push({ id: pieceId(parent.id, 0), category: parent.category, cents: plan.rest, pct: null });
  const old = await all(db, 'SELECT id, category FROM transactions WHERE split_of = ?', parent.id);
  const oldCat = new Map([[parent.id, parent.category], ...old.map((o) => [o.id, o.category])]);
  const zelles = await all(db, `SELECT id, payback_of FROM transactions
    WHERE payback_of = ? OR payback_of IN (SELECT id FROM transactions WHERE split_of = ?)`, parent.id, parent.id);
  const stmts = [db.prepare('DELETE FROM transactions WHERE split_of = ?').bind(parent.id)];
  for (const r of rows) stmts.push(insertPiece(db, parent.id, pieceNo(r.id), r.category, sign * r.cents / 100, r.pct));
  // the charge keeps its category from here on (a sync or a merchant rule would move the rest piece with it);
  // split_was keeps what user_category was before its first split, for unsplit to put back
  stmts.push(db.prepare(`UPDATE transactions SET split_was = CASE WHEN is_split = 1 THEN split_was ELSE COALESCE(user_category, 0) END,
    is_split = 1, user_category = 1 WHERE id = ?`).bind(parent.id));
  for (const z of zelles) {
    const cat = oldCat.get(z.payback_of);
    const to = rows.find((r) => r.id === z.payback_of && r.category === cat) || rows.find((r) => r.category === cat)
      || rows.find((r) => r.id === pieceId(parent.id, 0)) || rows[0];
    if (to.id !== z.payback_of) stmts.push(db.prepare('UPDATE transactions SET payback_of = ? WHERE id = ?').bind(to.id, z.id));
  }
  return stmts;
}

// Not split anymore: user_category goes back to what it was before the split (split_was; NULL = split before it was kept)
const UNSPLIT_SET = 'is_split = 0, user_category = COALESCE(split_was, user_category), split_was = NULL';

/** Statements that put a split back to one transaction: Zelles linked to a piece move to the whole charge */
export function unsplitStatements(db, parentId) {
  return [
    db.prepare('UPDATE transactions SET payback_of = ? WHERE payback_of IN (SELECT id FROM transactions WHERE split_of = ?)').bind(parentId, parentId),
    db.prepare('DELETE FROM transactions WHERE split_of = ?').bind(parentId),
    db.prepare(`UPDATE transactions SET ${UNSPLIT_SET} WHERE id = ?`).bind(parentId),
  ];
}

/**
 * Pieces follow their parent: date, account, name, merchant, pending, logo, budget month and label, and the
 * rest piece (~s0) its category. Reads only pieces (index tx_split_of); writes only rows that differ.
 * Run after anything that changes a parent (sync, "Counts in", a label) and before Zelles follow their charge.
 */
export const followSplits = (db) => db.prepare(`UPDATE transactions AS s SET date = p.date, name = p.name, merchant = p.merchant,
    pending = p.pending, logo = p.logo, account_id = p.account_id, item_id = p.item_id, plaid_category = p.plaid_category,
    plaid_detailed = p.plaid_detailed, budget_date = p.budget_date, label_id = p.label_id, label_manual = p.label_manual,
    category = CASE WHEN s.id = p.id || '~s0' THEN p.category ELSE s.category END
  FROM transactions p
  WHERE s.split_of IS NOT NULL AND p.id = s.split_of AND (s.date IS NOT p.date OR s.name IS NOT p.name
    OR s.merchant IS NOT p.merchant OR s.pending IS NOT p.pending OR s.logo IS NOT p.logo OR s.account_id IS NOT p.account_id
    OR s.item_id IS NOT p.item_id OR s.plaid_category IS NOT p.plaid_category OR s.plaid_detailed IS NOT p.plaid_detailed
    OR s.budget_date IS NOT p.budget_date OR s.label_id IS NOT p.label_id OR s.label_manual IS NOT p.label_manual
    OR (s.id = p.id || '~s0' AND s.category IS NOT p.category))`);

/**
 * How a split changes when its parent's amount does (the bank finalizes a tip, a pending charge posts for a
 * different amount): percent pieces rescale, dollar pieces stay, the rest piece takes up the difference.
 * pieces: the current rows ({ id, split_of, amount, category, split_pct }). Returns null when nothing changes,
 * { unsplit: true } when the dollar pieces no longer fit (or the charge became a refund or $0), else
 * { plan } for splitStatements.
 */
export function rescalePlan(parentAmount, pieces) {
  const sum = Math.round(pieces.reduce((s, p) => s + Math.round(p.amount * 100), 0));
  if (sum === Math.round(parentAmount * 100)) return null;
  const sign = parentAmount < 0 ? -1 : 1;
  if (!parentAmount || pieces.some((p) => Math.sign(p.amount) !== sign)) return { unsplit: true };
  const entered = pieces.filter((p) => !isRest(p)).sort((a, b) => pieceNo(a.id) - pieceNo(b.id))
    .map((p) => (p.split_pct != null ? { category: p.category, pct: p.split_pct } : { category: p.category, cents: toCents(p.amount) }));
  try { return { plan: planSplit(toCents(parentAmount), entered) }; } catch { return { unsplit: true }; }
}

/**
 * After a sync: splits whose parent's amount changed are redone by rescalePlan (or put back to one transaction),
 * pieces whose parent went away are deleted, and a parent left with no pieces isn't split anymore. Reads only
 * pieces and their parents. Run before paybackStatements, so Zelles follow their (new) piece.
 */
export async function rescaleSplits(db) {
  const stmts = [
    db.prepare('DELETE FROM transactions WHERE split_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions p WHERE p.id = transactions.split_of)'),
  ];
  const rows = await all(db, `SELECT s.id, s.split_of, s.amount, s.category, s.split_pct, p.amount AS total, p.category AS parent_category
    FROM transactions s JOIN transactions p ON p.id = s.split_of WHERE s.split_of IS NOT NULL`);
  const byParent = new Map();
  for (const r of rows) (byParent.get(r.split_of) || byParent.set(r.split_of, []).get(r.split_of)).push(r);
  for (const [id, pieces] of byParent) {
    const parent = { id, amount: pieces[0].total, category: pieces[0].parent_category };
    const r = rescalePlan(parent.amount, pieces);
    if (!r) continue;
    stmts.push(...(r.unsplit ? unsplitStatements(db, id) : await splitStatements(db, parent, r.plan)));
  }
  stmts.push(db.prepare(`UPDATE transactions SET ${UNSPLIT_SET} WHERE is_split = 1
    AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.split_of = transactions.id)`));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

/** Refuses a parent that can't be split (400) */
export function checkSplittable(parent) {
  if (parent.shared_entry) throw bad('This is what your partner paid: change your share from Shared');
  if (NON_SPEND.includes(parent.category)) {
    throw bad(`A ${{ Income: 'paycheck or other income', Shared: 'settle-up with your partner' }[parent.category] || 'transfer'} can't be split`);
  }
  if (parent.payback_of) throw bad('This payment pays back a charge, so it follows that charge. Unlink it first.');
  if (parent.paid_for || parent.funds) throw bad('A card payment can\'t be split');
  if (parent.refund_of) throw bad('A refund of a whole charge can\'t be split');
  if (parent.refunded) throw bad('This charge was refunded in full, so it counts nowhere and can\'t be split');
  if (!parent.amount) throw bad('There is nothing to split');
}
