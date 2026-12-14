// Shared expenses with your partner ("Jane owes you $170"). Everything between you lives in the category Shared,
// which never counts as spending (NON_SPEND), and the balance is the sum of the Shared rows since the day you
// started tracking. Plaid's signs do the arithmetic (positive = money out, so she owes you):
//   her share of a charge you paid       a split piece in Shared (src/split.js)        +210
//   your share of something she paid     a "she paid" entry's Shared row (below)        -40
//   her Zelle to you / yours to her      the Zelle itself, moved to Shared on sync     -170 / +40
// Your partner (name, the name(s) her Zelles carry, the start date) is in the settings table, never in code.
// The start date only decides which Zelles settle up on their own; what you share by hand always counts.
import { all, first, getSettings, nowIso, batchChunks, NOT_REFUNDED, PARTNER_KEYS, LOGO_SQL, PREFS_JOIN } from './db.js';
import { CATEGORIES, NON_SPEND, SHARED, categorize, p2pOf, isPeerPayment } from './categories.js';

// "She paid" entries sit on this virtual account (no bank, no balance), so every Activity join and spending
// total takes them like any account's. The Accounts page, net worth and the card advisor leave it out.
export const PARTNER_ACCOUNT = 'partner';

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
// a real calendar day (not 2026-02-30)
const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const clean = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
// A name as a set of words, so "CHHABRA ARSHIYA" matches "Arshiya Chhabra": lowercased, punctuation and
// extra spaces aside, words sorted
const nameKey = (s) => (typeof s === 'string' ? s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ') : '');

/** Your partner from the settings ({ name, since, zelleNames: as nameKey }), or null when you're not tracking */
export function partnerFrom(settings) {
  const name = clean(settings.partnerName);
  if (!name || !isDate(settings.partnerSince)) return null;
  return { name, since: settings.partnerSince, zelleNames: (settings.partnerZelleNames || '').split(',').map(nameKey).filter(Boolean) };
}
export const partnerOf = async (db) => partnerFrom(await getSettings(db));

/**
 * A Zelle with your partner (either way), on or after the start date: it settles up, so it goes to Shared.
 * t: { name, amount, date }. Matched on who the bank's description names (p2pOf), in any word order (nameKey).
 */
export function settles(partner, t) {
  if (!partner?.zelleNames.length || !t.date || t.date < partner.since) return false;
  const who = p2pOf(t)?.who;
  return Boolean(who) && partner.zelleNames.includes(nameKey(who));
}

/**
 * Why a transaction can't take this category (PATCH /api/transactions/:id), or null when it can. Your share of
 * something she paid stays spending, else the entry breaks. Plain Shared is for Zelles (a settle-up); her part
 * of a charge is a piece ("Shared with <name>"), so the charge stays your spending for the rest.
 */
export async function sharedCategoryError(db, id, category) {
  if (!NON_SPEND.includes(category)) return null;
  const t = await first(db, 'SELECT name, merchant, amount, category, split_of, shared_entry FROM transactions WHERE id = ?', id);
  if (!t) return null;
  if (t.shared_entry) return t.category === SHARED ? null : 'Your share of what she paid needs a spending category';
  if (category !== SHARED || t.split_of || t.category === SHARED || t.category === 'Zelle & Venmo' || p2pOf(t) || isPeerPayment(t)) return null;
  const partner = await partnerOf(db);
  return `Use Shared with ${partner ? partner.name : 'your partner'} to share part of a charge`;
}

/**
 * After your partner settings change (or you stop tracking): rows the settle-up rule moved to Shared before
 * go back to their own category (rules and Plaid's), and the rule runs again on everything from the start
 * date. Rows you categorized yourself (user_category) are never touched, so "Not a settle-up" stays put.
 * Reads the rows from the earlier of the two start dates (tx_date index); runs only when the settings are saved.
 */
export async function resettle(db, before, after) {
  const from = [before?.since, after?.since].filter(Boolean).sort()[0];
  if (!from) return 0;
  const rows = await all(db, `SELECT id, date, name, merchant, amount, category, plaid_category, plaid_detailed FROM transactions
    WHERE date >= ? AND user_category = 0 AND account_id <> '${PARTNER_ACCOUNT}' AND split_of IS NULL AND is_split IS NOT 1
      AND payback_of IS NULL AND paid_for IS NULL AND funds IS NULL AND refund_of IS NULL`, from);
  let rules = null;
  const stmts = [];
  for (const r of rows) {
    let want = r.category;
    if (settles(after, r)) want = SHARED;
    else if (r.category === SHARED) {
      rules ||= await all(db, 'SELECT pattern, category FROM rules');
      want = categorize({ name: r.name, merchant: r.merchant, personal_finance_category: { primary: r.plaid_category, detailed: r.plaid_detailed } }, rules);
    }
    if (want !== r.category) stmts.push(db.prepare('UPDATE transactions SET category = ? WHERE id = ? AND user_category = 0').bind(want, r.id));
  }
  await batchChunks(db, stmts);
  return stmts.length;
}

/**
 * Save your partner: { partnerName, partnerZelleNames, partnerSince } (any of them; the rest stay). An empty
 * name stops tracking: the settings are cleared and auto-settled Zelles go back to their own category, while
 * shared charges and "she paid" entries stay until you remove them. Sets up the virtual account and reruns
 * the settle-up rule (resettle).
 */
export async function savePartner(db, body) {
  const settings = await getSettings(db);
  const before = partnerFrom(settings);
  const pick = (k) => (k in body ? body[k] : settings[k]);
  const name = clean(pick('partnerName'));
  const stmts = [];
  let after = null;
  if (!name) {
    stmts.push(...PARTNER_KEYS.map((k) => db.prepare('DELETE FROM settings WHERE key = ?').bind(k)));
  } else {
    if (name.length > 40) throw bad('Keep the name to 40 characters');
    const since = pick('partnerSince');
    if (!isDate(since)) throw bad('Pick the date to start from (YYYY-MM-DD)');
    const zelle = clean(pick('partnerZelleNames') ?? '').split(',').map(clean).filter(Boolean).join(', ');
    if (zelle.length > 200) throw bad('Keep the Zelle names to 200 characters');
    after = partnerFrom({ partnerName: name, partnerSince: since, partnerZelleNames: zelle });
    for (const [k, v] of [['partnerName', name], ['partnerZelleNames', zelle], ['partnerSince', since]]) {
      stmts.push(db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, v));
    }
    stmts.push(db.prepare(`INSERT INTO accounts (account_id, item_id, name, type, subtype, current, hidden, updated_at)
      VALUES ('${PARTNER_ACCOUNT}', NULL, ?, 'depository', 'partner', NULL, 0, ?)
      ON CONFLICT(account_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`).bind(`Paid by ${name}`, nowIso()));
  }
  await db.batch(stmts);
  const moved = await resettle(db, before, after);
  return { partner: after && { name: after.name, since: after.since }, moved };
}

// The Shared rows that count toward the balance (table aliased t): her pieces of charges and "she paid" entries
// whatever their date, and Zelles that settled up: on their own from the start date on, or by your pick
// (user_category) any day. The literal category keeps the partial index tx_shared in use, so only Shared rows
// are read; a refunded charge's pieces drop out (NOT_REFUNDED).
const SHARED_ROWS = `t.category = 'Shared' AND (t.date >= ? OR t.user_category = 1 OR t.split_of IS NOT NULL
  OR t.account_id = '${PARTNER_ACCOUNT}') AND ${NOT_REFUNDED}`;

/** Who owes whom: positive = she owes you */
export async function sharedBalance(db, partner) {
  const r = await first(db, `SELECT ROUND(COALESCE(SUM(t.amount), 0), 2) AS b FROM transactions t WHERE ${SHARED_ROWS}`, partner.since);
  return (r?.b || 0) + 0; // never -0
}

const KIND = (r) => (r.split_of ? 'charge' : r.shared_entry ? 'paid' : 'settle');

/**
 * GET /api/shared: { name, since, balance, items } where items are the latest 100 Shared rows: her share of a
 * charge you paid (kind 'charge', with the charge's merchant), what she paid (kind 'paid', with the entry) and
 * the Zelles that settled up (kind 'settle'). Each carries what its transaction sheet needs.
 */
export async function sharedView(db) {
  const settings = await getSettings(db);
  const partner = partnerFrom(settings);
  if (!partner) return { name: null, since: null, zelleNames: '', balance: 0, items: [] };
  const [balance, rows] = await Promise.all([
    sharedBalance(db, partner),
    all(db, `SELECT t.id, t.date, t.budget_date, t.name, t.merchant, t.amount, t.category, t.pending, t.user_category, t.split_of, t.shared_entry,
        t.label_id, ${LOGO_SQL} AS logo, p.tile_color AS tile_color, p.icon_url AS icon, t.logo IS NOT NULL AS has_logo, COALESCE(p.hide_logo, 0) AS logo_hidden,
        a.name AS account, a.mask, a.type AS account_type, a.color AS account_color,
        CASE WHEN t.split_of IS NOT NULL THEN (SELECT COALESCE(c.merchant, c.name) FROM transactions c WHERE c.id = t.split_of) END AS charge_merchant,
        CASE WHEN t.split_of IS NOT NULL THEN (SELECT c.amount FROM transactions c WHERE c.id = t.split_of) END AS charge_amount,
        m.shared_paid AS paid, m.split_pct AS my_pct, m.category AS my_category
      FROM transactions t LEFT JOIN accounts a ON a.account_id = t.account_id ${PREFS_JOIN}
        LEFT JOIN transactions m ON t.shared_entry IS NOT NULL AND m.id = 'shared-' || t.shared_entry || '-me'
      WHERE ${SHARED_ROWS} ORDER BY t.date DESC, t.id DESC LIMIT 100`, partner.since),
  ]);
  const items = rows.map((r) => {
    const kind = KIND(r);
    const p2p = kind === 'settle' ? p2pOf(r) : null;
    const description = kind === 'charge' ? r.charge_merchant || r.merchant || r.name
      : kind === 'paid' ? r.merchant || r.name
        : p2p ? `Zelle ${p2p.dir} ${p2p.who}` : r.merchant || r.name;
    return { ...r, kind, description };
  });
  return { name: partner.name, since: partner.since, zelleNames: settings.partnerZelleNames || '', balance, items };
}

// ---- "She paid" entries ----
const meId = (entry) => `shared-${entry}-me`;
const herId = (entry) => `shared-${entry}-her`;

/** A body's entry: { amount (what she paid, dollars), note, category, date, pct (your share, %, default 50) } */
function entryFrom(body, old = {}) {
  const pick = (k) => (k in body ? body[k] : old[k]);
  const paid = Math.round(Number(pick('amount')) * 100);
  if (!Number.isFinite(paid) || paid <= 0) throw bad('Enter what she paid, more than $0');
  if (paid > 1e8) throw bad('That amount is too large');
  const pct = pick('pct') == null || pick('pct') === '' ? 50 : Number(pick('pct'));
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw bad('Your share must be more than 0% and at most 100%');
  const mine = Math.round(paid * pct / 100);
  if (mine <= 0) throw bad('Your share is less than a cent');
  const note = clean(pick('note'));
  if (!note) throw bad('Say what it was for');
  if (note.length > 80) throw bad('Keep the note to 80 characters');
  const category = pick('category');
  if (!CATEGORIES.includes(category) || NON_SPEND.includes(category)) throw bad('Pick a spending category');
  const date = pick('date');
  if (!isDate(date)) throw bad('Date must be YYYY-MM-DD');
  return { paid, pct, mine, note, category, date };
}

// The entry as the page edits it, from its "your share" row
const entryOut = (m) => m && ({ id: m.shared_entry, amount: m.shared_paid, pct: m.split_pct, mine: m.amount, note: m.merchant,
  category: m.category, date: m.date, label_id: m.label_id });

async function entryRow(db, entry) {
  const m = await first(db, `SELECT * FROM transactions WHERE id = ? AND shared_entry = ?`, meId(entry), entry);
  if (!m) throw Object.assign(new Error('Not found'), { status: 404 });
  return m;
}

/** "She paid": your share as spending in its category, and minus your share in Shared (you owe her) */
export async function addEntry(db, body) {
  const partner = await partnerOf(db);
  if (!partner) throw bad('Set up your partner in Settings first');
  const e = entryFrom(body);
  const entry = crypto.randomUUID();
  const now = nowIso();
  const insert = `INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category, pending, user_category,
      created_at, shared_entry, shared_paid, split_pct) VALUES (?, '${PARTNER_ACCOUNT}', NULL, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)`;
  await db.batch([
    db.prepare(insert).bind(meId(entry), e.date, e.note, e.note, e.mine / 100, e.category, now, entry, e.paid / 100, e.pct),
    db.prepare(insert).bind(herId(entry), e.date, e.note, e.note, -e.mine / 100, SHARED, now, entry, null, null),
  ]);
  return entryOut(await entryRow(db, entry));
}

/** Change an entry (any of its fields); both rows follow */
export async function updateEntry(db, entry, body) {
  const m = await entryRow(db, entry);
  const e = entryFrom(body, { amount: m.shared_paid, pct: m.split_pct, note: m.merchant, category: m.category, date: m.date });
  await db.batch([
    db.prepare(`UPDATE transactions SET date = ?, name = ?, merchant = ?, amount = ?, category = ?, shared_paid = ?, split_pct = ?,
        budget_date = CASE WHEN date = ? THEN budget_date END WHERE id = ?`)
      .bind(e.date, e.note, e.note, e.mine / 100, e.category, e.paid / 100, e.pct, e.date, meId(entry)),
    db.prepare('UPDATE transactions SET date = ?, name = ?, merchant = ?, amount = ? WHERE id = ?')
      .bind(e.date, e.note, e.note, -e.mine / 100, herId(entry)),
  ]);
  return entryOut(await entryRow(db, entry));
}

/** Delete an entry: both rows go */
export async function deleteEntry(db, entry) {
  await entryRow(db, entry);
  await db.batch([
    db.prepare('DELETE FROM label_removed WHERE tx_id IN (?, ?)').bind(meId(entry), herId(entry)),
    db.prepare('DELETE FROM transactions WHERE shared_entry = ?').bind(entry),
  ]);
  return { ok: true };
}
