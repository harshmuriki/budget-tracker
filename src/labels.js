// Trip and event labels ("Denver trip", Mar 3-9). A label tags the spending in its dates on its own; you check
// the list and take it off anything that doesn't belong, or add it to something by hand. One label per transaction.
import { all, first, nowIso, NOT_REFUNDED } from './db.js';
import { recurring } from './insights.js';
import { followSplits } from './split.js';
import { NON_SPEND_SQL } from './categories.js';

const OPEN_END = '9999-12-31'; // a label with no end date runs on until you give it one
// Fixed costs a trip doesn't change: labels never take them on their own (you can still add them by hand)
const NEVER_AUTO = ['Bills & Utilities', 'Housing', 'Loans'].map((c) => `'${c}'`).join(', ');
// the day n days after YYYY-MM-DD s (n < 0: before)
const addDays = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// a real calendar day (not 2026-02-30)
const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// The pieces of a split charge carry the charge's label (followSplits), and a Zelle linked to the charge (or piece)
// it pays back (payback_of) carries that one's label, so the label's total and "Keep out of budgets" treat them
// as one. Statements to run after anything that changes a charge's label or a link.
export const followLabels = (db) => [followSplits(db), db.prepare(`UPDATE transactions AS z SET label_id = c.label_id, label_manual = 0
  FROM transactions c WHERE z.payback_of IS NOT NULL AND c.id = z.payback_of AND z.label_id IS NOT c.label_id`)];

// Merchants that charge you on a schedule (rent, Netflix, the phone bill), from the Recurring page's detection
// (Plaid's streams plus our own): a trip doesn't change them, so labels never take them on their own
async function regulars(env) {
  const { items } = await recurring(env);
  return new Set(items.map((i) => (i.merchant || '').toLowerCase().trim()).filter(Boolean));
}

/**
 * Tags each label's untagged spending in its dates (by t.date), optionally only within from..to: charges and
 * partial refunds on visible cards and bank accounts, not Income, Transfers (card payments) or Shared, not bills,
 * rent or loans, not regular merchants, not what your partner paid (src/shared.js; you can add those by hand),
 * and not anything you took this label off. When two labels share days the older one (lower id) keeps them: a
 * label also takes rows a newer label tagged on its own (never ones tagged by hand). Reads only the label's
 * dates (tx_date index).
 */
export async function tagLabels(env, labels, { from, to } = {}) {
  if (!labels.length) return;
  const db = env.DB;
  const regular = await regulars(env);
  const stmts = [];
  for (const l of [...labels].sort((a, b) => a.id - b.id)) {
    const lo = from && from > l.start_date ? from : l.start_date;
    const hi = to && to < (l.end_date || OPEN_END) ? to : l.end_date || OPEN_END;
    if (lo > hi) continue;
    const rows = await all(db,
      `SELECT t.id, t.merchant FROM transactions t JOIN accounts a ON a.account_id = t.account_id
       WHERE t.date >= ? AND t.date <= ? AND (t.label_id IS NULL OR (t.label_manual = 0 AND t.label_id > ?)) AND a.hidden = 0 AND a.type IN ('credit','depository')
         AND t.category NOT IN (${NON_SPEND_SQL}, ${NEVER_AUTO}) AND t.account_id <> 'partner' AND t.paid_for IS NULL AND t.funds IS NULL AND t.payback_of IS NULL
         AND t.split_of IS NULL -- a split charge is tagged as one; its pieces follow it
         AND NOT (t.amount < 0 AND a.type = 'depository') -- money people send you (a roommate's rent) isn't trip spending
         AND NOT EXISTS (SELECT 1 FROM label_removed r WHERE r.label_id = ? AND r.tx_id = t.id)`, lo, hi, l.id, l.id);
    const ids = rows.filter((r) => !regular.has((r.merchant || '').toLowerCase().trim())).map((r) => r.id);
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      stmts.push(db.prepare(`UPDATE transactions SET label_id = ?, label_manual = 0
        WHERE (label_id IS NULL OR (label_manual = 0 AND label_id > ?)) AND id IN (${part.map(() => '?').join(',')})`).bind(l.id, l.id, ...part));
    }
  }
  stmts.push(...followLabels(db));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

/**
 * After a sync: tag the new and changed rows (dates = theirs) with any label whose range touches them, so charges
 * that post days after a trip still join it. Also drops auto-tags from rows that have since become Income or a
 * Transfer (pairing a payment, your recategorizing). Costs nothing when no label touches those dates.
 */
export async function tagNewRows(env, dates) {
  const ds = dates.filter(Boolean).sort();
  if (!ds.length) return;
  const db = env.DB;
  await db.prepare(`UPDATE transactions SET label_id = NULL
    WHERE label_id IS NOT NULL AND label_manual = 0 AND category IN (${NON_SPEND_SQL}) AND split_of IS NULL`).run();
  const labels = await all(db, 'SELECT id, start_date, end_date FROM labels WHERE start_date <= ? AND COALESCE(end_date, ?) >= ?',
    ds[ds.length - 1], OPEN_END, ds[0]);
  await tagLabels(env, labels, { from: ds[0], to: ds[ds.length - 1] });
}

/**
 * Days label `id` gave up (it was on start..end, now on its new dates, or none when deleted) go to the other
 * labels that cover them. Reads nothing when no other label touches those days.
 */
async function retagFreed(env, id, start, end, now) {
  const wins = !now ? [[start, end]] : [
    ...(now.start > start ? [[start, now.start <= end ? addDays(now.start, -1) : end]] : []),
    ...(now.end < end ? [[now.end >= start ? addDays(now.end, 1) : start, end]] : []),
  ];
  for (const [from, to] of wins) {
    const others = await all(env.DB, 'SELECT id, start_date, end_date FROM labels WHERE id <> ? AND start_date <= ? AND COALESCE(end_date, ?) >= ?',
      id, to, OPEN_END, from);
    await tagLabels(env, others, { from, to });
  }
}

/**
 * Every label with how many transactions it has and their net total (refunds netted), newest first. Shared rows
 * (your partner's share of a charge) aren't yours, so they're left out: the total is what the trip cost you. The
 * count is of the same rows as the total (a refunded charge and its refund cancel out), as Activity counts them.
 */
export function listLabels(db) {
  return all(db, `SELECT l.id, l.name, l.start_date, l.end_date, l.exclude,
      (SELECT COUNT(*) FROM transactions t JOIN accounts a ON a.account_id = t.account_id
        WHERE t.label_id = l.id AND a.hidden = 0 AND t.paid_for IS NULL AND ${NOT_REFUNDED} AND t.category <> 'Shared') AS n,
      (SELECT ROUND(COALESCE(SUM(t.amount), 0), 2) FROM transactions t JOIN accounts a ON a.account_id = t.account_id
        WHERE t.label_id = l.id AND a.hidden = 0 AND t.paid_for IS NULL AND ${NOT_REFUNDED} AND t.category <> 'Shared') AS total
    FROM labels l ORDER BY l.start_date DESC, l.id DESC`);
}

/**
 * Create (id null) or change a label: { name, start_date, end_date (null = still going), exclude }.
 * New dates tag what's now in range; narrowed dates take the label off auto-tagged rows now outside it
 * (ones you tagged by hand keep it), and other labels covering those days take them.
 */
export async function saveLabel(env, id, body) {
  const db = env.DB;
  const old = id == null ? null : await first(db, 'SELECT * FROM labels WHERE id = ?', id);
  if (id != null && !old) throw Object.assign(new Error('Not found'), { status: 404 });
  const name = 'name' in body || !old ? (typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '') : old.name;
  if (!name) throw bad('Give the label a name');
  if (name.length > 40) throw bad('Keep the name to 40 characters');
  const start = 'start_date' in body || !old ? body.start_date : old.start_date;
  if (!isDate(start)) throw bad('Start date must be YYYY-MM-DD');
  const end = 'end_date' in body ? (body.end_date === '' || body.end_date == null ? null : body.end_date) : old?.end_date ?? null;
  if (end !== null && !isDate(end)) throw bad('End date must be YYYY-MM-DD, or empty while it is still going');
  if (end !== null && end < start) throw bad('The end date is before the start date');
  const exclude = 'exclude' in body ? (body.exclude ? 1 : 0) : old?.exclude ?? 0;
  if (await first(db, 'SELECT 1 FROM labels WHERE name = ? AND id IS NOT ?', name, id ?? null)) throw bad(`There is already a label called ${name}`);

  let labelId = id;
  if (old) {
    await db.batch([
      db.prepare('UPDATE labels SET name = ?, start_date = ?, end_date = ?, exclude = ? WHERE id = ?').bind(name, start, end, exclude, id),
      db.prepare(`UPDATE transactions SET label_id = NULL WHERE label_id = ? AND label_manual = 0 AND (date < ? OR date > ?)`)
        .bind(id, start, end || OPEN_END),
      ...followLabels(db),
    ]);
  } else {
    const r = await db.prepare('INSERT INTO labels (name, start_date, end_date, exclude, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(name, start, end, exclude, nowIso()).run();
    labelId = r.meta.last_row_id;
  }
  if (!old || old.start_date !== start || old.end_date !== end) await tagLabels(env, [{ id: labelId, start_date: start, end_date: end }]);
  if (old) await retagFreed(env, id, old.start_date, old.end_date || OPEN_END, { start, end: end || OPEN_END });
  return (await listLabels(db)).find((l) => l.id === labelId);
}

/** Delete a label: its transactions go back to having none, or to another label that covers their days */
export async function deleteLabel(env, id) {
  const db = env.DB;
  const old = await first(db, 'SELECT start_date, end_date FROM labels WHERE id = ?', id);
  await db.batch([
    db.prepare('UPDATE transactions SET label_id = NULL, label_manual = 0 WHERE label_id = ?').bind(id),
    db.prepare('DELETE FROM label_removed WHERE label_id = ?').bind(id),
    db.prepare('DELETE FROM labels WHERE id = ?').bind(id),
  ]);
  if (old) await retagFreed(env, id, old.start_date, old.end_date || OPEN_END);
}

/**
 * Put a label on a transaction by hand (labelId), or take its label off (null). A label you take off, or
 * replace with another, never tags that transaction on its own again. On a piece of a split charge it's the
 * whole charge's label: it goes on (or comes off) the charge and every piece.
 */
export async function setTxLabel(db, txId, labelId) {
  const piece = await first(db, 'SELECT split_of FROM transactions WHERE id = ?', txId);
  if (piece?.split_of) txId = piece.split_of;
  const tx = await first(db, 'SELECT id, label_id, payback_of FROM transactions WHERE id = ?', txId);
  if (!tx) throw Object.assign(new Error('Not found'), { status: 404 });
  if (tx.payback_of) throw bad('This payment takes the label of the charge it pays back');
  if (labelId != null && !(await first(db, 'SELECT 1 FROM labels WHERE id = ?', labelId))) throw bad('Unknown label');
  if (tx.label_id === labelId) return;
  const stmts = [];
  if (tx.label_id != null) stmts.push(db.prepare('INSERT OR IGNORE INTO label_removed (label_id, tx_id) VALUES (?, ?)').bind(tx.label_id, txId));
  if (labelId != null) stmts.push(db.prepare('DELETE FROM label_removed WHERE label_id = ? AND tx_id = ?').bind(labelId, txId));
  stmts.push(db.prepare('UPDATE transactions SET label_id = ?, label_manual = ? WHERE id = ?').bind(labelId, labelId != null ? 1 : 0, txId));
  stmts.push(...followLabels(db));
  await db.batch(stmts);
}
