import { plaid, RECONNECT_CODES, EXPIRING } from './plaid.js';
import { categorize, countsInFromMemo, SHARED } from './categories.js';
import { all, first, batchChunks, nowIso } from './db.js';
import { cleanName, wireName } from './names.js';
import { tagNewRows, followLabels } from './labels.js';
import { rescaleSplits, followSplits } from './split.js';
import { partnerOf, settles } from './shared.js';

async function saveAccounts(env, itemId, accounts) {
  const db = env.DB;
  const stmts = accounts.map((a) => db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype, current, available, credit_limit, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(account_id) DO UPDATE SET name=excluded.name, official_name=excluded.official_name, mask=excluded.mask,
       type=excluded.type, subtype=excluded.subtype, current=excluded.current, available=excluded.available,
       credit_limit=excluded.credit_limit, updated_at=excluded.updated_at`,
  ).bind(a.account_id, itemId, a.name, a.official_name ?? null, a.mask ?? null, a.type, a.subtype ?? null,
    a.balances.current ?? null, a.balances.available ?? null, a.balances.limit ?? null, nowIso()));
  await batchChunks(db, stmts);
}

export async function saveHoldings(env, item) {
  const db = env.DB;
  const h = await plaid(env, '/investments/holdings/get', { access_token: item.access_token });
  await saveAccounts(env, item.item_id, h.accounts);
  const secs = Object.fromEntries(h.securities.map((s) => [s.security_id, s]));
  const ids = h.accounts.map((a) => a.account_id);
  const stmts = ids.map((id) => db.prepare('DELETE FROM holdings WHERE account_id=?').bind(id));
  for (const x of h.holdings) {
    const s = secs[x.security_id] || {};
    stmts.push(db.prepare('INSERT OR REPLACE INTO holdings (account_id, security_id, symbol, name, quantity, value) VALUES (?,?,?,?,?,?)')
      .bind(x.account_id, x.security_id, s.ticker_symbol || null, s.name || null, x.quantity ?? null, x.institution_value ?? null));
  }
  await batchChunks(db, stmts);
  await saveInvestmentHistory(env, item, h.securities);
}

/**
 * Buys, sells, deposits and dividends (Plaid keeps up to 24 months). The first sync takes all of it,
 * later ones the last 60 days. Some brokerages, Fidelity included, send no holdings list, so the
 * Investments page rebuilds positions from this history.
 */
async function saveInvestmentHistory(env, item, holdingSecurities = []) {
  const db = env.DB;
  const have = await first(db, 'SELECT COUNT(*) AS n FROM inv_transactions WHERE item_id=?', item.item_id);
  const days = have?.n ? 60 : 730;
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const txs = [];
  const secs = new Map(holdingSecurities.map((s) => [s.security_id, s]));
  for (let offset = 0; offset < 5000;) {
    const r = await plaid(env, '/investments/transactions/get', { access_token: item.access_token, start_date: start, end_date: end, options: { count: 500, offset } });
    for (const s of r.securities) secs.set(s.security_id, s);
    txs.push(...r.investment_transactions);
    offset += r.investment_transactions.length;
    if (!r.investment_transactions.length || offset >= r.total_investment_transactions) break;
  }
  const stmts = [...secs.values()].map((s) => db.prepare(
    `INSERT INTO securities (security_id, ticker, name, type, close_price, close_price_as_of, is_cash)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(security_id) DO UPDATE SET ticker=excluded.ticker, name=excluded.name, type=excluded.type,
       close_price=COALESCE(excluded.close_price, securities.close_price), close_price_as_of=COALESCE(excluded.close_price_as_of, securities.close_price_as_of), is_cash=excluded.is_cash`,
  ).bind(s.security_id, s.ticker_symbol || null, s.name || null, s.type || null, s.close_price ?? null, s.close_price_as_of || null,
    s.is_cash_equivalent || s.type === 'cash' ? 1 : 0));
  for (const t of txs) {
    stmts.push(db.prepare(
      `INSERT OR REPLACE INTO inv_transactions (id, item_id, account_id, security_id, date, name, type, subtype, amount, quantity, price)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(t.investment_transaction_id, item.item_id, t.account_id, t.security_id || null, t.date, t.name, t.type, t.subtype || null,
      t.amount ?? 0, t.quantity ?? 0, t.price ?? null));
  }
  await batchChunks(db, stmts);
}

// partner: from shared.js partnerOf; a Zelle with her settles up, so it goes to Shared (unless you picked a category)
function txRow(t, itemId, rules, stamp, partner) {
  const cp = (t.counterparties || []).find((c) => c.type === 'merchant') || (t.counterparties || [])[0] || {};
  // a wire names the person on the other end better than anything Plaid fills in
  const merchant = wireName(t.name) || t.merchant_name || cp.name || cleanName(t.name);
  const logo = t.logo_url || cp.logo_url || null;
  const pfc = t.personal_finance_category || {};
  return [
    t.transaction_id, t.account_id, itemId, t.date, t.name, merchant, t.amount,
    settles(partner, t) ? SHARED : categorize({ ...t, merchant }, rules), pfc.primary || null, pfc.detailed || null, t.pending ? 1 : 0,
    t.pending_transaction_id || null, logo, countsInFromMemo(t.name, t.date), stamp,
    // the card network's merchant category code (beta in Plaid, mostly on card charges): decides which card bonus a charge earns
    /^\d{4}$/.test(t.merchant_category_code || '') ? t.merchant_category_code : null,
  ];
}

// A sync that worked clears the item's error, except the "access ends soon" warning (bind EXPIRING twice):
// the connection keeps working until it expires, so that one stays until you reconnect.
const OK_STATUS = `status = CASE WHEN last_error = ? THEN status ELSE 'ok' END, last_error = CASE WHEN last_error = ? THEN last_error END`;

/**
 * Sync one item. Pulls up to maxPages pages of /transactions/sync (500 each) so a single
 * Worker invocation stays small; call again while `hasMore` is true.
 * Returns the newly added transactions (only when the item had synced before, so the
 * first history import never triggers alerts).
 */
export async function syncItem(env, item, { maxPages = 3 } = {}) {
  const db = env.DB;
  const stamp = nowIso();
  try {
    if (item.kind === 'investments') {
      await saveHoldings(env, item);
      await db.prepare(`UPDATE items SET ${OK_STATUS}, last_sync=? WHERE item_id=?`).bind(EXPIRING, EXPIRING, stamp, item.item_id).run();
      return { added: [], hasMore: false };
    }

    const rules = await all(db, 'SELECT pattern, category FROM rules');
    const partner = await partnerOf(db);
    const firstSync = !item.cursor;
    let cursor, hasMore, pages, added, modified, removed, accounts;
    // If the bank changes data mid-pagination, Plaid wants the whole pass redone from the starting cursor,
    // so the pages fetched so far are thrown away (nothing is written until the loop ends).
    for (let attempt = 1; ; attempt++) {
      cursor = item.cursor || undefined;
      hasMore = true;
      pages = 0;
      added = [];
      modified = [];
      removed = [];
      accounts = null;
      try {
        while (hasMore && pages < maxPages) {
          const r = await plaid(env, '/transactions/sync', { access_token: item.access_token, cursor, count: 500 });
          added.push(...r.added);
          modified.push(...r.modified);
          removed.push(...r.removed);
          accounts = r.accounts && r.accounts.length ? r.accounts : accounts;
          hasMore = r.has_more;
          cursor = r.next_cursor;
          pages++;
        }
        break;
      } catch (err) {
        if (err.code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' || attempt >= 3) throw err;
      }
    }

    if (accounts) await saveAccounts(env, item.item_id, accounts);
    else await saveAccounts(env, item.item_id, (await plaid(env, '/accounts/get', { access_token: item.access_token })).accounts);

    // budget_date: a month you picked (or one read from the note earlier) is kept
    const upsert = `INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category, plaid_category, plaid_detailed, pending, pending_id, logo, budget_date, created_at, mcc)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date, name=excluded.name, merchant=excluded.merchant, amount=excluded.amount,
        plaid_category=excluded.plaid_category, plaid_detailed=excluded.plaid_detailed, pending=excluded.pending, logo=excluded.logo,
        mcc = COALESCE(excluded.mcc, transactions.mcc),
        budget_date = COALESCE(transactions.budget_date, excluded.budget_date),
        category = CASE WHEN transactions.user_category=1 THEN transactions.category ELSE excluded.category END`;
    const stmts = [...added, ...modified].map((t) => db.prepare(upsert).bind(...txRow(t, item.item_id, rules, stamp, partner)));
    // A posted transaction replacing a pending one keeps the category you picked for the pending one.
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(
        `UPDATE transactions SET category=(SELECT category FROM transactions WHERE id=?1), user_category=1
         WHERE id=?2 AND EXISTS (SELECT 1 FROM transactions WHERE id=?1 AND user_category=1)`,
      ).bind(t.pending_transaction_id, t.transaction_id));
    }
    // ...and the month you picked for it to count in
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(
        `UPDATE transactions SET budget_date=(SELECT budget_date FROM transactions WHERE id=?1)
         WHERE id=?2 AND EXISTS (SELECT 1 FROM transactions WHERE id=?1 AND budget_date IS NOT NULL)`,
      ).bind(t.pending_transaction_id, t.transaction_id));
    }
    // ...and a Zelle you linked to the charge it pays back stays linked; Zelles linked to a pending charge
    // move to the posted one
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(
        `UPDATE transactions SET payback_of=(SELECT payback_of FROM transactions WHERE id=?1), payback_was=(SELECT payback_was FROM transactions WHERE id=?1)
         WHERE id=?2 AND EXISTS (SELECT 1 FROM transactions WHERE id=?1 AND payback_of IS NOT NULL)`,
      ).bind(t.pending_transaction_id, t.transaction_id));
      stmts.push(db.prepare('UPDATE transactions SET payback_of=?2 WHERE payback_of=?1').bind(t.pending_transaction_id, t.transaction_id));
    }
    // ...and your note on it
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(
        `UPDATE transactions SET note=(SELECT note FROM transactions WHERE id=?1)
         WHERE id=?2 AND note IS NULL AND EXISTS (SELECT 1 FROM transactions WHERE id=?1 AND note IS NOT NULL)`,
      ).bind(t.pending_transaction_id, t.transaction_id));
    }
    // ...and its trip label (or that you took one off it)
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(
        `UPDATE transactions SET label_id=(SELECT label_id FROM transactions WHERE id=?1), label_manual=(SELECT label_manual FROM transactions WHERE id=?1)
         WHERE id=?2 AND label_id IS NULL AND EXISTS (SELECT 1 FROM transactions WHERE id=?1 AND label_id IS NOT NULL)`,
      ).bind(t.pending_transaction_id, t.transaction_id));
      stmts.push(db.prepare('INSERT OR IGNORE INTO label_removed (label_id, tx_id) SELECT label_id, ?2 FROM label_removed WHERE tx_id=?1')
        .bind(t.pending_transaction_id, t.transaction_id));
    }
    // ...and its split into categories: the pieces (and Zelles linked to one) move to the posted charge
    // (a different posted amount, a tip, is rescaled by rescaleSplits in pairTransactions)
    for (const t of added) {
      if (!t.pending_transaction_id) continue;
      stmts.push(db.prepare(`UPDATE transactions SET payback_of = ?2 || substr(payback_of, length(?1) + 1)
        WHERE payback_of IS NOT NULL AND substr(payback_of, 1, length(?1) + 2) = ?1 || '~s'`).bind(t.pending_transaction_id, t.transaction_id));
      stmts.push(db.prepare('UPDATE transactions SET id = ?2 || substr(id, length(?1) + 1), split_of = ?2 WHERE split_of = ?1')
        .bind(t.pending_transaction_id, t.transaction_id));
      stmts.push(db.prepare('UPDATE transactions SET is_split = 1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM transactions WHERE split_of = ?2)')
        .bind(t.pending_transaction_id, t.transaction_id));
    }
    for (const r of removed) {
      stmts.push(db.prepare('DELETE FROM transactions WHERE id=?').bind(r.transaction_id));
      stmts.push(db.prepare('DELETE FROM transactions WHERE split_of=?').bind(r.transaction_id)); // its pieces, if split
      stmts.push(db.prepare('DELETE FROM label_removed WHERE tx_id=?').bind(r.transaction_id));
    }
    stmts.push(db.prepare(`UPDATE items SET cursor=?, ${OK_STATUS}, last_sync=? WHERE item_id=?`).bind(cursor, EXPIRING, EXPIRING, stamp, item.item_id));
    await batchChunks(db, stmts);
    // pairs only change when transactions do (most syncs bring nothing new)
    if (added.length || modified.length || removed.length) await pairTransactions(db);
    if (!hasMore) await refreshExtras(env, item);
    // trip labels take charges that post after you made the label (only labels whose dates touch these rows),
    // after the recurring streams are fresh so rent and subscriptions stay out
    if (added.length || modified.length) await tagNewRows(env, [...added, ...modified].map((t) => t.date)).catch((e) => console.error('labels', e.message));

    return { added: firstSync ? [] : added, hasMore, count: added.length };
  } catch (err) {
    const status = RECONNECT_CODES.has(err.code) ? 'reconnect' : 'error';
    await db.prepare('UPDATE items SET status=?, last_error=? WHERE item_id=?').bind(status, String(err.message).slice(0, 300), item.item_id).run();
    return { added: [], hasMore: false, error: err.message };
  }
}

/**
 * A charge paid off at once from the bank (Bilt rent: "Bilt Housing Payment" +$1,500 and "Payment - Bilt Housing"
 * -$1,500 on the card the same day) is one expense, not an expense and a refund. Links each such payment to its
 * charge (paid_for), and files the payment as a Transfer so the charge counts once in its own category.
 * A pair: same account, opposite amounts to the cent, at most a day apart, and the money-in side says "payment".
 */
export async function pairTransactions(db) {
  // a split charge whose amount changed gets its pieces redone (pieces never pair: only whole charges do)
  await rescaleSplits(db);
  // D1 bills every row a query reads. Each lookup below stays inside one account's date window
  // (indexes tx_account_date, tx_date) and checks claimed links by index, so a run reads a few
  // thousand rows instead of scanning the whole table once per transaction.
  await db.batch([
    db.prepare(`UPDATE transactions AS pay SET paid_for = (
        SELECT c.id FROM transactions c
        WHERE c.account_id = pay.account_id AND c.date BETWEEN date(pay.date, '-1 day') AND date(pay.date, '+1 day')
          AND c.id <> pay.id AND c.pending = 0 AND c.amount > 0 AND ROUND(c.amount, 2) = -ROUND(pay.amount, 2)
          AND c.category NOT IN ('Transfer', 'Income') AND c.split_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.paid_for = c.id)
        ORDER BY c.date, c.id LIMIT 1)
      WHERE pay.amount < 0 AND pay.pending = 0 AND pay.paid_for IS NULL AND pay.split_of IS NULL AND pay.account_id <> 'partner'
        AND (LOWER(pay.name) LIKE '%payment%' OR LOWER(COALESCE(pay.merchant, '')) LIKE '%payment%')`),
    // the charge went away (Plaid removed it): show the payment again
    db.prepare('UPDATE transactions SET paid_for = NULL WHERE paid_for IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions c WHERE c.id = transactions.paid_for)'),
    // a re-synced payment gets its category from Plaid again; keep it a Transfer unless you picked one
    db.prepare("UPDATE transactions SET category = 'Transfer' WHERE paid_for IS NOT NULL AND user_category = 0 AND category <> 'Transfer'"),

    // Card payments from your bank: money out of a bank account for exactly a payment one of your cards received
    // (a Transfer), at most 3 days apart. Both sides are then Transfers, so the bank side ("BILT CARD HOUSING")
    // doesn't count as spending on top of the charges it paid for. Each card payment takes one bank row.
    db.prepare(`UPDATE transactions AS b SET funds = (
        SELECT c.id FROM transactions c JOIN accounts ca ON ca.account_id = c.account_id
        WHERE c.date BETWEEN date(b.date, '-3 day') AND date(b.date, '+3 day')
          AND ca.type = 'credit' AND c.account_id <> b.account_id AND c.pending = 0 AND c.amount < 0
          AND c.category = 'Transfer' AND c.refund_of IS NULL AND ROUND(c.amount, 2) = -ROUND(b.amount, 2) AND c.split_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.funds = c.id)
        ORDER BY c.date, c.id LIMIT 1)
      WHERE b.amount > 0 AND b.pending = 0 AND b.funds IS NULL AND b.split_of IS NULL
        AND b.account_id IN (SELECT account_id FROM accounts WHERE type = 'depository' AND account_id <> 'partner')`),
    db.prepare(`UPDATE transactions SET funds = NULL WHERE funds IS NOT NULL AND EXISTS (
        SELECT 1 FROM transactions o WHERE o.funds = transactions.funds AND o.rowid < transactions.rowid)`),
    db.prepare('UPDATE transactions SET funds = NULL WHERE funds IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions c WHERE c.id = transactions.funds)'),
    db.prepare("UPDATE transactions SET category = 'Transfer' WHERE funds IS NOT NULL AND user_category = 0 AND category <> 'Transfer'"),

    // Refunds: money back on the same account for exactly a charge's amount, 0-60 days after it, from the same
    // place (same bank description, or the same merchant: "AMEX UBER ONE CREDIT" is Uber). Each refund takes the
    // latest charge before it that no other refund has taken.
    db.prepare(`UPDATE transactions AS r SET refund_of = (
        SELECT c.id FROM transactions c
        WHERE c.account_id = r.account_id AND c.date BETWEEN date(r.date, '-60 day') AND r.date
          AND c.id <> r.id AND c.pending = 0 AND c.amount > 0 AND ROUND(c.amount, 2) = -ROUND(r.amount, 2)
          AND (LOWER(c.name) = LOWER(r.name) OR LOWER(c.merchant) = LOWER(r.merchant))
          AND c.category NOT IN ('Transfer', 'Income', 'Shared') AND c.refund_of IS NULL AND c.split_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.refund_of = c.id)
          AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.paid_for = c.id)
        ORDER BY c.date DESC, c.id LIMIT 1)
      WHERE r.amount < 0 AND r.pending = 0 AND r.refund_of IS NULL AND r.paid_for IS NULL AND r.payback_of IS NULL
        AND r.split_of IS NULL AND r.is_split IS NOT 1 AND r.category NOT IN ('Transfer', 'Income', 'Shared')
        AND r.account_id <> 'partner'`), // what your partner paid (src/shared.js) and settle-ups are never refunds
    // two refunds can't share a charge: keep the first link
    db.prepare(`UPDATE transactions SET refund_of = NULL WHERE refund_of IS NOT NULL AND EXISTS (
        SELECT 1 FROM transactions o WHERE o.refund_of = transactions.refund_of AND o.rowid < transactions.rowid)`),
    db.prepare('UPDATE transactions SET refund_of = NULL WHERE refund_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions c WHERE c.id = transactions.refund_of)'),
    // a refund counts against the same category as its charge, so they cancel (unless you picked one yourself)
    db.prepare(`UPDATE transactions SET category = (SELECT c.category FROM transactions c WHERE c.id = transactions.refund_of)
      WHERE refund_of IS NOT NULL AND user_category = 0
        AND category <> (SELECT c.category FROM transactions c WHERE c.id = transactions.refund_of)`),
    ...paybackStatements(db),
  ]);
}

/**
 * Zelles you linked to the charge they pay back (payback_of, set from the Zelle's sheet; never automatic):
 * a Zelle whose charge went away (Plaid removed it) goes back to what it was before linking, and the rest
 * follow their charge's category and budget month. Run after every sync and after you change a charge.
 * Both read only linked Zelles (index tx_payback_of). First the pieces of split charges follow theirs, since
 * a Zelle can pay back a piece.
 */
export function paybackStatements(db) {
  return [
    followSplits(db),
    db.prepare(`UPDATE transactions SET category = COALESCE(json_extract(payback_was, '$.category'), category),
        user_category = COALESCE(json_extract(payback_was, '$.user_category'), 0),
        budget_date = json_extract(payback_was, '$.budget_date'),
        label_id = (SELECT l.id FROM labels l WHERE l.id = json_extract(payback_was, '$.label_id')),
        label_manual = CASE WHEN EXISTS (SELECT 1 FROM labels l WHERE l.id = json_extract(payback_was, '$.label_id'))
          THEN COALESCE(json_extract(payback_was, '$.label_manual'), 0) ELSE 0 END,
        payback_of = NULL, payback_was = NULL
      WHERE payback_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions c WHERE c.id = transactions.payback_of)`),
    db.prepare(`UPDATE transactions AS z SET category = c.category, budget_date = COALESCE(c.budget_date, c.date)
      FROM transactions c
      WHERE z.payback_of IS NOT NULL AND c.id = z.payback_of
        AND (z.category IS NOT c.category OR z.budget_date IS NOT COALESCE(c.budget_date, c.date))`),
    ...followLabels(db),
  ];
}

// ---- Extras: Plaid's recurring streams, card liabilities, and investments on a banking connection ----
// Fetched at most every 6 hours (or right away after you grant access / a webhook says there's news).
const EXTRAS_EVERY_MS = 6 * 3600e3;
// The bank doesn't offer it for this connection: stop asking
const SKIP_CODES = new Set(['PRODUCTS_NOT_SUPPORTED', 'INVALID_PRODUCT', 'PRODUCT_NOT_ENABLED', 'NO_INVESTMENT_ACCOUNTS', 'NO_LIABILITY_ACCOUNTS', 'NO_ACCOUNTS']);
const list = (s) => (s ? s.split(',').filter(Boolean) : []);

async function saveStreams(env, item) {
  const db = env.DB;
  const r = await plaid(env, '/transactions/recurring/get', { access_token: item.access_token });
  const amt = (a) => (a && typeof a.amount === 'number' ? a.amount : null);
  const stmts = [db.prepare('DELETE FROM plaid_streams WHERE item_id=?').bind(item.item_id)];
  for (const s of r.outflow_streams || []) {
    stmts.push(db.prepare(
      `INSERT OR REPLACE INTO plaid_streams (stream_id, item_id, account_id, merchant, frequency, avg_amount, last_amount, first_date, last_date, next_date, is_active, status, txn_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(s.stream_id, item.item_id, s.account_id, s.merchant_name || cleanName(s.description || ''), s.frequency,
      amt(s.average_amount), amt(s.last_amount), s.first_date || null, s.last_date || null, s.predicted_next_date || null,
      s.is_active ? 1 : 0, s.status || null, (s.transaction_ids || []).slice(-1)[0] || null, nowIso()));
  }
  await batchChunks(db, stmts);
}

async function saveLiabilities(env, item) {
  const db = env.DB;
  const r = await plaid(env, '/liabilities/get', { access_token: item.access_token });
  const stmts = (r.liabilities?.credit || []).filter((c) => c.account_id).map((c) => db.prepare(
    `INSERT OR REPLACE INTO card_liabilities (account_id, item_id, statement_balance, statement_date, minimum_payment, due_date, last_payment_amount, last_payment_date, is_overdue, apr, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(c.account_id, item.item_id, c.last_statement_balance ?? null, c.last_statement_issue_date || null, c.minimum_payment_amount ?? null,
    c.next_payment_due_date || null, c.last_payment_amount ?? null, c.last_payment_date || null, c.is_overdue ? 1 : 0,
    (c.aprs || []).find((a) => a.apr_type === 'purchase_apr')?.apr_percentage ?? null, nowIso()));
  await batchChunks(db, stmts);
}

/**
 * Refresh the extras a connection can give: Plaid's recurring list (cards and bank accounts), card due dates
 * and minimum payments (Liabilities), and holdings for investment accounts on a banking connection (Robinhood).
 * A product you haven't OK'd lands in items.needs_consent (the Accounts page then offers "Allow"); one the bank
 * doesn't offer lands in items.extras_skip. Never fails the sync.
 */
export async function refreshExtras(env, item, { force = false } = {}) {
  const db = env.DB;
  if (item.kind === 'investments') return; // its holdings sync on every run already
  if (!force && item.extras_at && Date.now() - Date.parse(item.extras_at) < EXTRAS_EVERY_MS) return;
  const types = new Set((await all(db, 'SELECT type FROM accounts WHERE item_id=?', item.item_id)).map((a) => a.type));
  const need = new Set(list(item.needs_consent));
  const skip = new Set(list(item.extras_skip));
  // what the bank offers for this connection (free to ask), fetched only if a product needs your OK
  let offered = null;
  const offers = async (product) => {
    offered ||= await plaid(env, '/item/get', { access_token: item.access_token })
      .then((r) => new Set([...(r.item.available_products || []), ...(r.item.billed_products || []), ...(r.item.consented_products || [])]))
      .catch(() => new Set([product]));
    return offered.has(product);
  };
  const run = async (product, fn) => {
    if (skip.has(product)) return;
    try { await fn(); need.delete(product); }
    catch (e) {
      // only offer "Allow" for what the bank can actually give (Bilt has no card due dates, for one)
      if (e.code === 'ADDITIONAL_CONSENT_REQUIRED') { if (await offers(product)) need.add(product); else { skip.add(product); need.delete(product); } }
      else if (SKIP_CODES.has(e.code)) { skip.add(product); need.delete(product); }
      else if (e.code !== 'PRODUCT_NOT_READY') console.error(`extras ${product} ${item.institution}`, e.message);
    }
  };
  if (types.has('credit') || types.has('depository')) await run('recurring', () => saveStreams(env, item));
  if (types.has('credit')) await run('liabilities', () => saveLiabilities(env, item));
  if (types.has('investment')) await run('investments', () => saveHoldings(env, item));
  await db.prepare('UPDATE items SET needs_consent=?, extras_skip=?, extras_at=? WHERE item_id=?')
    .bind([...need].join(',') || null, [...skip].join(',') || null, nowIso(), item.item_id).run();
}

export async function syncAll(env, opts) {
  const items = await all(env.DB, 'SELECT * FROM items');
  const added = [];
  const errors = [];
  for (const item of items) {
    const r = await syncItem(env, item, opts);
    added.push(...r.added);
    if (r.error) errors.push(`${item.institution}: ${r.error}`);
  }
  return { added, errors };
}

export async function getItem(env, itemId) {
  return first(env.DB, 'SELECT * FROM items WHERE item_id=?', itemId);
}
