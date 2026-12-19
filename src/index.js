import { ensureSchema, all, first, getSettings, DEFAULT_SETTINGS, PARTNER_KEYS, nowIso, batchChunks, localDate, monthOf, budgetsFor, INCOME_KEY, LOGO_SQL, PREFS_JOIN, COUNT_DATE, NOT_REFUNDED, NOT_EXCLUDED, NOT_SPLIT, hexColor } from './db.js';
import { plaid } from './plaid.js';
import { syncAll, syncItem, getItem, refreshExtras } from './sync.js';
import { plaidWebhook, ensureWebhooks, webhookUrl } from './webhooks.js';
import { overview, recurring, categoryAverages, netWorth, monthlyTotals, investments, investmentHistory } from './insights.js';
import { checkAlerts, sendSummary, sendEmail, isMondayLocal } from './email.js';
import { vapidKeys, savePushDevice, sendPush, nightlyCheckIn } from './push.js';
import { CATEGORIES, NON_SPEND, NON_SPEND_SQL, BUDGET_KEYS, CATEGORY_LIMIT_KEYS, BUCKETS, GROUPS } from './categories.js';
import { CARD_CATALOG, catalogChoices } from './cards.js';
import { yourCards, rankCards, cardAnswers, txRewards } from './advisor.js';
import { refreshPerks } from './research.js';
import { oidcEnabled, sessionUser, handleAuth } from './oidc.js';
import { P2P, categorize, isPeerPayment, p2pOf } from './categories.js';
import { paybackStatements } from './sync.js';
import { listLabels, saveLabel, deleteLabel, setTxLabel, followLabels } from './labels.js';
import { savePartner, sharedView, addEntry, updateEntry, deleteEntry, sharedCategoryError } from './shared.js';
import { planSplit, enteredFrom, splitParent, splitStatements, unsplitStatements, checkSplittable, isRest, pieceNo } from './split.js';
import { personalEnvironment, personalEnvironments, assertDatabaseOwner } from './tenancy.js';
import { createHousehold, inviteMember, acceptInvitation, deleteExpense, createSettlement, deleteSettlement } from './household.js';
import { shareTransaction, householdViewForEnv } from './household-budget.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// ---- Cloudflare Access ----
// When the app sits behind Cloudflare Access, every request carries a pass Access signed
// (Cf-Access-Jwt-Assertion). A valid pass for this app proves who you are, so no app password is
// needed. Checked: signature (Access's public keys), audience (this app), issuer and expiry.
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
let accessKeys = { at: 0, keys: [] };
async function accessKey(env, kid) {
  if (!accessKeys.keys.some((k) => k.kid === kid) || Date.now() - accessKeys.at > 3600e3) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    accessKeys = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = accessKeys.keys.find((k) => k.kid === kid);
  return jwk ? crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']) : null;
}
async function accessUser(req, env) {
  if (!env.ACCESS_AUD || !env.ACCESS_TEAM_DOMAIN) return null;
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  try {
    const [h, p, s] = token.split('.');
    const header = JSON.parse(new TextDecoder().decode(b64u(h)));
    const claims = JSON.parse(new TextDecoder().decode(b64u(p)));
    const key = await accessKey(env, header.kid);
    if (!key) return null;
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), new TextEncoder().encode(`${h}.${p}`));
    const aud = [].concat(claims.aud || []);
    if (!ok || !aud.includes(env.ACCESS_AUD) || claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}` || !(claims.exp * 1000 > Date.now())) return null;
    return typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
  } catch { return null; }
}

// Who may call the API: a Cloudflare Access pass, else a Pocket ID session, else APP_PASSWORD.
// Once Pocket ID is set up the password no longer opens the app.
async function identityFor(req, env) {
  const access = await accessUser(req, env);
  if (access) return { email: access };
  if (oidcEnabled(env)) {
    const email = await sessionUser(req, env);
    return email ? { email } : null;
  }
  const expected = env.APP_PASSWORD || '';
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!expected || got.length !== expected.length) return null;
  const enc = new TextEncoder();
  return crypto.subtle.timingSafeEqual(enc.encode(got), enc.encode(expected)) ? { legacyOwner: true } : null;
}

// The agent token (AGENT_TOKEN, a bearer) lets Claude Code use the API even with Pocket ID on, but only for these
// routes: reading spending and transactions, and the per-transaction edits the app makes (category, month, split,
// label, Zelle link, labels, shared entries). Never Plaid connections, sync, settings, email or paid lookups.
const AGENT_ROUTES = new Set([
  'GET /api/overview', 'GET /api/months', 'GET /api/budgets', 'GET /api/recurring', 'PUT /api/recurring/pinned', 'GET /api/accounts', 'GET /api/labels',
  'GET /api/shared', 'GET /api/transactions', 'GET /api/transactions/summary', 'GET /api/transactions/:id/split',
  'GET /api/transactions/:id/paybacks', 'GET /api/transactions/:id/payback-candidates', 'GET /api/transactions/:id/rewards', 'GET /api/cards',
  'PATCH /api/transactions/:id', 'PUT /api/transactions/:id/split', 'DELETE /api/transactions/:id/split',
  'PUT /api/transactions/:id/label', 'DELETE /api/transactions/:id/label',
  'PUT /api/transactions/:id/payback', 'DELETE /api/transactions/:id/payback',
  'POST /api/labels', 'PATCH /api/labels/:id', 'POST /api/shared/entries', 'PATCH /api/shared/entries/:id',
]);

async function agentToken(req, env) {
  const expected = env.AGENT_TOKEN || '';
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (expected.length < 32 || got.length !== expected.length) return false;
  const enc = new TextEncoder();
  return crypto.subtle.timingSafeEqual(enc.encode(got), enc.encode(expected));
}

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

// ---------- Overview / insights ----------
route('GET', '/api/overview', (env, req, url) => overview(env, monthOfParam(url.searchParams)));
route('GET', '/api/months', (env) => monthlyTotals(env));
route('GET', '/api/investments', (env) => investments(env));
route('GET', '/api/investments/history', (env) => investmentHistory(env));
route('GET', '/api/recurring', (env) => recurring(env));
// "Not recurring": hide a merchant from the Recurring page, or { hidden: false } to show it again
route('PUT', '/api/recurring/hidden', async (env, req) => {
  const { merchant, hidden } = await req.json();
  const name = typeof merchant === 'string' ? merchant.trim() : '';
  if (!name) return json({ error: 'merchant is required' }, 400);
  await env.DB.batch(hidden === false
    ? [env.DB.prepare('DELETE FROM recurring_hidden WHERE merchant=?').bind(name)]
    : [env.DB.prepare('INSERT OR REPLACE INTO recurring_hidden (merchant, hidden_at) VALUES (?, ?)').bind(name, nowIso()),
      env.DB.prepare('DELETE FROM recurring_pinned WHERE merchant=?').bind(name)]);
  return { ok: true };
});
// "Recurring": list a merchant as a monthly bill even when detection can't find it, or { pinned: false } to stop
route('PUT', '/api/recurring/pinned', async (env, req) => {
  const { merchant, pinned } = await req.json();
  const name = typeof merchant === 'string' ? merchant.trim() : '';
  if (!name) return json({ error: 'merchant is required' }, 400);
  await env.DB.batch(pinned === false
    ? [env.DB.prepare('DELETE FROM recurring_pinned WHERE merchant=?').bind(name)]
    : [env.DB.prepare('INSERT OR REPLACE INTO recurring_pinned (merchant, pinned_at) VALUES (?, ?)').bind(name, nowIso()),
      env.DB.prepare('DELETE FROM recurring_hidden WHERE merchant=?').bind(name)]);
  return { ok: true };
});

// ---------- Transactions ----------
const TX_SORTS = {
  recent: 't.date DESC, t.created_at DESC, t.id',
  oldest: 't.date ASC, t.created_at ASC, t.id',
  // by size whichever way the money went: a $3,000 paycheck ranks with a $3,000 charge
  high: 'ABS(t.amount) DESC, t.date DESC, t.id',
  low: 'ABS(t.amount) ASC, t.date DESC, t.id',
};
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || '');
// The ?month= asked for (null if none); a malformed one is the caller's mistake (400)
function monthOfParam(p) {
  const m = p.get('month');
  if (m && !isMonth(m)) throw Object.assign(new Error('month must be YYYY-MM'), { status: 400 });
  return m || null;
}

// A label id from the URL or a body; anything else is the caller's mistake (400)
function labelIdOf(v) {
  const id = Number(v);
  if (!Number.isInteger(id) || id < 1) throw Object.assign(new Error('label must be a label id'), { status: 400 });
  return id;
}

// The WHERE clause shared by the transaction list and its summary
function txFilters(p) {
  // A payment that paid off one charge at once, or a refund of a whole charge, shows as part of that charge;
  // a charge split across categories shows as its pieces. What your partner paid shows as your share alone
  // (src/shared.js): its Shared row, what you owe her, is on the Shared page.
  const where = ['t.paid_for IS NULL', 't.refund_of IS NULL', NOT_SPLIT, "NOT (t.shared_entry IS NOT NULL AND t.category = 'Shared')"];
  const args = [];
  const month = monthOfParam(p);
  if (month) { where.push(`${COUNT_DATE} >= ? AND ${COUNT_DATE} <= ?`); args.push(`${month}-01`, `${month}-31`); }
  if (isDate(p.get('from'))) { where.push(`${COUNT_DATE} >= ?`); args.push(p.get('from')); }
  if (isDate(p.get('to'))) { where.push(`${COUNT_DATE} <= ?`); args.push(p.get('to')); }
  if (p.get('category')) { where.push('t.category = ?'); args.push(p.get('category')); }
  // several categories at once, e.g. everything in the Living budget
  const cats = (p.get('cats') || '').split(',').filter((c) => CATEGORIES.includes(c));
  if (cats.length) { where.push(`t.category IN (${cats.map(() => '?').join(',')})`); args.push(...cats); }
  if (p.get('account')) { where.push('t.account_id = ?'); args.push(p.get('account')); }
  if (p.get('merchant')) { where.push('LOWER(t.merchant) = LOWER(?)'); args.push(p.get('merchant')); }
  if (p.get('q')) {
    // % and _ in the search are plain characters, not wildcards
    const q = `%${p.get('q').replace(/[\\%_]/g, '\\$&')}%`;
    where.push("(t.merchant LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\' OR t.note LIKE ? ESCAPE '\\')"); args.push(q, q, q);
  }
  // one trip or event label (labels.id)
  const label = p.get('label') ? labelIdOf(p.get('label')) : null;
  if (label) { where.push('t.label_id = ?'); args.push(label); }
  return { where, args, hasCategory: Boolean(p.get('category') || cats.length), hasLabel: Boolean(label) };
}

route('GET', '/api/transactions', async (env, req, url) => {
  const p = url.searchParams;
  const { where, args } = txFilters(p);
  const limit = Math.min(Math.max(1, Number(p.get('limit')) || 100), 500);
  const offset = Number(p.get('offset')) || 0;
  const rows = await all(env.DB,
    `SELECT t.id, t.date, t.budget_date, t.name, t.merchant, t.amount, t.category, t.pending, ${LOGO_SQL} AS logo, p.tile_color AS tile_color, p.icon_url AS icon, t.user_category,
            t.logo IS NOT NULL AS has_logo, COALESCE(p.hide_logo, 0) AS logo_hidden,
            EXISTS (SELECT 1 FROM transactions x WHERE x.paid_for = COALESCE(t.split_of, t.id)) AS paid_now,
            (SELECT x.date FROM transactions x WHERE x.refund_of = COALESCE(t.split_of, t.id)) AS refunded_on, t.split_of,
            t.payback_of, CASE WHEN t.payback_of IS NOT NULL THEN (SELECT COALESCE(c.merchant, c.name) FROM transactions c WHERE c.id = t.payback_of) END AS payback_merchant,
            (SELECT ROUND(-SUM(x.amount), 2) FROM transactions x WHERE x.payback_of = t.id) AS paid_back,
            t.label_id, (SELECT l.name FROM labels l WHERE l.id = t.label_id) AS label,
            CASE WHEN t.split_of IS NULL THEN t.note ELSE (SELECT n.note FROM transactions n WHERE n.id = t.split_of) END AS note,
            t.shared_entry, t.shared_paid, t.split_pct, a.name AS account, a.mask, a.type AS account_type, a.color AS account_color
     FROM transactions t JOIN accounts a ON a.account_id=t.account_id ${PREFS_JOIN}
     WHERE ${where.join(' AND ')} AND a.hidden=0 ORDER BY ${TX_SORTS[p.get('sort')] || TX_SORTS.recent} LIMIT ? OFFSET ?`,
    ...args, limit + 1, offset);
  await addPaybackHints(env, rows);
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
});

// Totals and a day-by-day series for whatever the Activity page is filtered to.
// Without a category filter, "out" is spending (no transfers or card payments) and "in" is income.
// "net" is everything in view added up (a label's total), less your partner's share of charges (Shared) unless
// the view is a category. A label kept out of budgets is left out unless the view is that label.
route('GET', '/api/transactions/summary', async (env, req, url) => {
  const p = url.searchParams;
  const { where, args, hasCategory, hasLabel } = txFilters(p);
  // a refunded charge and its refund cancel out, so neither is in the totals
  const base = `FROM transactions t JOIN accounts a ON a.account_id=t.account_id WHERE ${where.join(' AND ')} AND a.hidden=0
    AND ${NOT_REFUNDED}${hasLabel ? '' : ` AND ${NOT_EXCLUDED}`}`;
  const out = hasCategory ? 't.amount > 0' : `t.amount > 0 AND t.category NOT IN (${NON_SPEND_SQL})`;
  const net = hasCategory ? 't.amount' : "CASE WHEN t.category = 'Shared' THEN 0 ELSE t.amount END";
  const inn = hasCategory ? 't.amount < 0' : `t.amount < 0 AND t.category = 'Income'`;
  const [days, cats, span] = await Promise.all([
    all(env.DB, `SELECT ${COUNT_DATE} AS date, ROUND(SUM(CASE WHEN ${out} THEN t.amount ELSE 0 END), 2) AS out,
                   ROUND(SUM(CASE WHEN ${inn} THEN -t.amount ELSE 0 END), 2) AS inn, COUNT(*) AS n
                 ${base} GROUP BY ${COUNT_DATE} ORDER BY ${COUNT_DATE}`, ...args),
    all(env.DB, `SELECT t.category, ROUND(SUM(t.amount), 2) AS spent ${base} AND ${out} GROUP BY t.category ORDER BY spent DESC`, ...args),
    first(env.DB, `SELECT MIN(t.date) AS first, MAX(t.date) AS last, MIN(${COUNT_DATE}) AS countFirst, MAX(${COUNT_DATE}) AS countLast,
                   ${hasLabel && !hasCategory ? "SUM(t.category <> 'Shared')" : 'COUNT(*)'} AS n, ROUND(COALESCE(SUM(${net}), 0), 2) AS net ${base}`, ...args),
  ]);
  // the bars go by the month each row counts in, so the range covers those dates (a charge moved
  // to next month still gets its bar)
  const today = localDate(env);
  return {
    from: isDate(p.get('from')) ? p.get('from') : span?.countFirst || null,
    to: isDate(p.get('to')) ? p.get('to') : span?.countLast > today ? span.countLast : today,
    count: span?.n || 0,
    // the first and last transaction actually in view (the list shows years when these differ)
    first: span?.first || null,
    last: span?.last || null,
    out: Math.round(days.reduce((s, d) => s + d.out, 0) * 100) / 100,
    in: Math.round(days.reduce((s, d) => s + d.inn, 0) * 100) / 100,
    net: span?.net || 0,
    days: days.map((d) => ({ date: d.date, out: d.out, in: d.inn, n: d.n })),
    categories: cats,
  };
});

route('PATCH', '/api/transactions/:id', async (env, req, url, params) => {
  // countIn: 'YYYY-MM', the month this one counts toward in budgets (it can be the month before or after)
  const { category, applyToMerchant, countIn, note } = await req.json();
  if (category !== undefined && !CATEGORIES.includes(category)) return json({ error: 'Unknown category' }, 400);
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 1000)) return json({ error: 'A note is text, up to 1,000 characters' }, 400);
  if (countIn !== undefined && !isMonth(countIn)) return json({ error: 'countIn must be YYYY-MM' }, 400);
  // Shared, Income and Transfer only where they fit (src/shared.js sharedCategoryError)
  const sharedError = category && await sharedCategoryError(env.DB, params.id, category);
  if (sharedError) return json({ error: sharedError }, 400);
  const tx = await first(env.DB, 'SELECT id, merchant, date, category, payback_of, split_of, is_split, shared_entry FROM transactions WHERE id=?', params.id);
  if (!tx) return json({ error: 'Not found' }, 404);
  // a Zelle linked to the charge it pays back takes that charge's category and month
  if (tx.payback_of && (category !== undefined || countIn !== undefined)) return json({ error: 'This payment follows the charge it pays back. Unlink it first.' }, 400);
  // a split charge's category is each piece's
  if (tx.is_split && category !== undefined) return json({ error: 'This charge is split: change the category of one of its pieces' }, 400);
  // what you owe your partner for something she paid follows the entry (change it from Shared)
  if (tx.shared_entry && tx.category === 'Shared' && (category !== undefined || countIn !== undefined)) return json({ error: 'Change this from the Shared page' }, 400);
  const stmts = [];
  // a note goes on the charge itself (a piece's note is its split charge's); empty clears it
  if (note !== undefined) stmts.push(env.DB.prepare('UPDATE transactions SET note=? WHERE id=?').bind((note || '').trim() || null, tx.split_of || tx.id));
  // Its own month is saved as its own date (not NULL), so a note on it can't move it again. A piece counts in
  // its charge's month, so on a piece this moves the whole charge (and its pieces follow).
  if (countIn) stmts.push(env.DB.prepare('UPDATE transactions SET budget_date=? WHERE id=?').bind(countIn === tx.date.slice(0, 7) ? tx.date : `${countIn}-01`, tx.split_of || tx.id));
  let updated = 1;
  // Zelles linked to this charge follow its new category or month (paybackStatements)
  if (!category) {
    if (countIn) await env.DB.batch([...stmts, ...paybackStatements(env.DB)]);
    else if (stmts.length) await env.DB.batch(stmts); // only a note: nothing else to follow
    return { ok: true, updated };
  }
  stmts.push(env.DB.prepare('UPDATE transactions SET category=?, user_category=1 WHERE id=?').bind(category, params.id));
  // a piece changes on its own (and never makes a rule); the rest piece's category is its charge's
  if (tx.split_of) {
    if (isRest(tx)) stmts.push(env.DB.prepare('UPDATE transactions SET category=?, user_category=1, split_was=1 WHERE id=?').bind(category, tx.split_of));
  } else if (applyToMerchant && tx.merchant) {
    // one rule per merchant whatever its case, so an older "STARBUCKS" rule can't outrank this one
    stmts.push(env.DB.prepare('DELETE FROM rules WHERE LOWER(pattern)=LOWER(?) AND pattern<>?').bind(tx.merchant, tx.merchant));
    stmts.push(env.DB.prepare('INSERT INTO rules (pattern, category) VALUES (?, ?) ON CONFLICT(pattern) DO UPDATE SET category=excluded.category').bind(tx.merchant, category));
    // split charges and their pieces keep the categories you split them into
    const others = `LOWER(merchant)=LOWER(?) AND payback_of IS NULL AND split_of IS NULL AND is_split IS NOT 1 AND shared_entry IS NULL`;
    stmts.push(env.DB.prepare(`UPDATE transactions SET category=?, user_category=1 WHERE ${others}`).bind(category, tx.merchant));
    updated = (await first(env.DB, `SELECT COUNT(*) AS n FROM transactions WHERE ${others}`, tx.merchant)).n;
  }
  // now Income or a Transfer: off any label it took on its own, as the next sync would (tagNewRows)
  if (NON_SPEND.includes(category)) {
    stmts.push(env.DB.prepare(`UPDATE transactions SET label_id = NULL
      WHERE label_id IS NOT NULL AND label_manual = 0 AND category IN (${NON_SPEND_SQL}) AND split_of IS NULL`), ...followLabels(env.DB));
  }
  await env.DB.batch([...stmts, ...paybackStatements(env.DB)]);
  return { ok: true, updated };
});

// ---------- Paid back: a Zelle or Venmo someone sent you, linked to the charge it pays back ----------
// The Zelle takes the charge's category and budget month, so the charge counts net of it. You pick the
// charge from the Zelle's sheet; nothing links on its own. Several Zelles can pay back one charge.
const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });
const SHARES = [[1, 'all'], [1 / 2, '½'], [1 / 3, '⅓'], [1 / 4, '¼']];
// What a charge row carries to the page (enough for its tile, name and account)
const CHARGE_COLS = `t.id, t.date, t.budget_date, t.name, t.merchant, t.amount, t.category, t.pending, t.split_of, ${LOGO_SQL} AS logo,
  p.tile_color AS tile_color, p.icon_url AS icon, a.name AS account, a.mask, a.type AS account_type, a.color AS account_color`;
const CHARGE_FROM = `FROM transactions t JOIN accounts a ON a.account_id = t.account_id ${PREFS_JOIN}`;
// How much of a charge the Zelles linked to it pay back
const PAID_BACK = '(SELECT ROUND(-SUM(x.amount), 2) FROM transactions x WHERE x.payback_of = t.id) AS paid_back';
const fullyPaidBack = (c) => c.paid_back > 0 && c.paid_back >= c.amount - 0.01;
// Spending a Zelle can pay back: a charge in a spending category, not refunded or paid off at once. A split
// charge offers its pieces instead (NOT_REFUNDED leaves the charge itself out), so you pick the category it nets against.
const CHARGE_OK = `t.amount > 0 AND t.category NOT IN (${NON_SPEND_SQL}, '${P2P}')
  AND t.paid_for IS NULL AND t.payback_of IS NULL AND ${NOT_REFUNDED}`;

// A payment someone sent you: money in, through Zelle, Venmo and the like (a memo may have filed it under Housing)
async function paybackZelle(env, id) {
  const z = await first(env.DB, `SELECT id, date, name, merchant, amount, category, plaid_category, plaid_detailed, payback_of, payback_was,
      split_of, is_split FROM transactions WHERE id=?`, id);
  if (!z) throw Object.assign(new Error('Not found'), { status: 404 });
  if (z.split_of || z.is_split) throw badRequest('A payment split across categories can\'t pay back a charge. Unsplit it first.');
  if (z.category === 'Shared' && !z.payback_of) throw badRequest('This Zelle settles up with your partner. Mark it "Not a settle-up" first.');
  if (!(z.amount < 0 && (z.payback_was || z.category === P2P || isPeerPayment(z)))) {
    throw badRequest('Only money someone sent you through Zelle or Venmo can pay back a charge');
  }
  return z;
}

// An unlinked Zelle from someone whose Zelle you linked before (and newer than that one) gets a "Link to <merchant>?" hint
async function addPaybackHints(env, rows) {
  const open = rows.filter((r) => r.amount < 0 && !r.payback_of && (r.category === P2P || isPeerPayment(r)));
  if (!open.length) return;
  const memory = await all(env.DB, 'SELECT sender, merchant, since FROM payback_memory');
  if (!memory.length) return;
  const bySender = new Map(memory.map((m) => [m.sender.toLowerCase(), m]));
  for (const r of open) {
    const m = bySender.get((p2pOf(r)?.who || '').toLowerCase());
    if (m && (!m.since || r.date > m.since)) r.payback_hint = m.merchant;
  }
}

// Charges a Zelle may pay back: 5 from the 30 days up to it, closest in amount (or ½, ⅓, ¼ of it) first;
// with ?q=, charges whose merchant or description has it, from the half year before it. A charge from the
// merchant this sender paid back last time (this month or last) comes first, marked like_last_time.
route('GET', '/api/transactions/:id/payback-candidates', async (env, req, url, params) => {
  const z = await paybackZelle(env, params.id);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const who = p2pOf(z)?.who || null;
  const back = Math.abs(z.amount);
  let rows;
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    rows = await all(env.DB, `SELECT ${CHARGE_COLS}, ${PAID_BACK} ${CHARGE_FROM}
      WHERE t.date BETWEEN date(?, '-180 day') AND date(?, '+30 day') AND ${CHARGE_OK} AND a.hidden = 0
        AND (t.merchant LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\')
      ORDER BY t.date DESC, t.id LIMIT 20`, z.date, z.date, like, like);
  } else {
    rows = await all(env.DB, `SELECT ${CHARGE_COLS}, ${PAID_BACK} ${CHARGE_FROM}
      WHERE t.date BETWEEN date(?, '-30 day') AND date(?, '+10 day') AND ${CHARGE_OK} AND a.hidden = 0`, z.date, z.date); // a roommate can pay before the rent posts
  }
  // how far the Zelle is from the whole charge or a simple share of it (share: the one it matches to 1%)
  const score = (c) => {
    const [f, label] = SHARES.reduce((b, s) => (Math.abs(c.amount * s[0] - back) < Math.abs(c.amount * b[0] - back) ? s : b));
    c.off = Math.abs(c.amount * f - back) / back;
    if (c.off <= 0.01) c.share = label;
    return c;
  };
  rows = rows.filter((c) => c.id !== z.payback_of && !isPeerPayment(c)).map(score);
  if (!q) {
    // suggestions leave out charges already paid back in full (a search still lists them)
    rows = rows.filter((c) => !fullyPaidBack(c)).sort((a, b) => a.off - b.off || b.date.localeCompare(a.date)).slice(0, 5);
    const memory = who && await first(env.DB, 'SELECT merchant FROM payback_memory WHERE sender=?', who);
    if (memory) {
      const month = `${z.date.slice(0, 7)}-01`;
      const last = await first(env.DB, `SELECT ${CHARGE_COLS}, ${PAID_BACK} ${CHARGE_FROM}
        WHERE t.date BETWEEN date(?, '-1 month') AND date(?, '+1 month', '-1 day') AND ${CHARGE_OK} AND a.hidden = 0
          AND LOWER(COALESCE(t.merchant, t.name)) = LOWER(?) AND t.id IS NOT ?
        ORDER BY t.date DESC, t.id LIMIT 1`, month, month, memory.merchant, z.payback_of);
      if (last && !isPeerPayment(last) && !fullyPaidBack(last)) rows = [score({ ...last, like_last_time: true }), ...rows.filter((c) => c.id !== last.id)].slice(0, 5);
    }
  }
  const linked = z.payback_of ? await first(env.DB, `SELECT ${CHARGE_COLS} ${CHARGE_FROM} WHERE t.id = ?`, z.payback_of) : null;
  return { who, linked, candidates: rows.map(({ off, ...c }) => c) };
});

// The Zelles that pay back a charge (its sheet lists them)
route('GET', '/api/transactions/:id/paybacks', (env, req, url, params) => all(env.DB,
  `SELECT t.id, t.date, t.name, t.merchant, t.amount, a.name AS account, a.mask
   FROM transactions t JOIN accounts a ON a.account_id = t.account_id WHERE t.payback_of = ? ORDER BY t.date, t.id`, params.id));

// Link a Zelle to the charge it pays back: { charge: id }. Linking it to another charge moves it.
route('PUT', '/api/transactions/:id/payback', async (env, req, url, params) => {
  const { charge } = await req.json();
  if (typeof charge !== 'string' || !charge) throw badRequest('charge is required');
  if (charge === params.id) throw badRequest('A payment can\'t pay itself back');
  const z = await paybackZelle(env, params.id);
  // in_window: the same dates the search covers, from half a year before the Zelle to a month after it
  const c = await first(env.DB, `SELECT t.id, t.date, t.budget_date, t.name, t.merchant, t.amount, t.category, t.is_split, (${CHARGE_OK}) AS ok,
      (t.date BETWEEN date(?2, '-180 day') AND date(?2, '+30 day')) AS in_window,
      (SELECT ROUND(COALESCE(-SUM(x.amount), 0), 2) FROM transactions x WHERE x.payback_of = t.id AND x.id != ?3) AS paid_back
    FROM transactions t WHERE t.id = ?1`, charge, z.date, z.id);
  if (!c) throw badRequest('That charge was not found');
  if (c.is_split) throw badRequest('That charge is split: pick one of its pieces');
  if (!c.ok || isPeerPayment(c)) throw badRequest('Pick a charge: money you spent, not a Zelle, transfer, income or refunded charge');
  if (!c.in_window) throw badRequest('Pick a charge from the half year before this payment, or the month after it');
  // the other Zelles linked to it (not this one, if it's moving) plus this one can't pay back more than the charge
  if (c.paid_back + Math.abs(z.amount) > c.amount + 0.01) {
    throw badRequest(`That would pay back more than the charge ($${c.paid_back.toFixed(2)} of $${c.amount.toFixed(2)} is already paid back)`);
  }
  const countDate = c.budget_date || c.date;
  // what the Zelle was before its first link, to put back when it's unlinked
  const stmts = [env.DB.prepare(`UPDATE transactions SET
      payback_was = COALESCE(payback_was, json_object('category', category, 'user_category', user_category, 'budget_date', budget_date,
        'label_id', label_id, 'label_manual', label_manual)),
      payback_of = ?, category = ?, user_category = 1, budget_date = ? WHERE id = ?`).bind(c.id, c.category, countDate, z.id)];
  // remember the pair, so this person's next Zelle suggests this merchant first
  const who = p2pOf(z)?.who;
  const merchant = c.merchant || c.name;
  if (who && merchant) {
    stmts.push(env.DB.prepare(`INSERT INTO payback_memory (sender, merchant, since) VALUES (?, ?, ?)
      ON CONFLICT(sender) DO UPDATE SET merchant = excluded.merchant, since = MAX(COALESCE(since, ''), excluded.since)`).bind(who, merchant, z.date));
  }
  await env.DB.batch([...stmts, ...followLabels(env.DB)]);
  return { ok: true, category: c.category, budget_date: countDate, merchant };
});

// Unlink: the Zelle goes back to what it was before linking (category, month and label), like the automatic
// unlink when the charge goes away (paybackStatements). Only with nothing saved do rules and Plaid's category decide.
route('DELETE', '/api/transactions/:id/payback', async (env, req, url, params) => {
  const z = await paybackZelle(env, params.id);
  if (!z.payback_of) throw badRequest('This payment is not linked to a charge');
  let was = {};
  try { was = JSON.parse(z.payback_was || '{}') || {}; } catch { /* go by rules and Plaid */ }
  const category = CATEGORIES.includes(was.category) ? was.category
    : categorize({ name: z.name, merchant: z.merchant, personal_finance_category: { primary: z.plaid_category, detailed: z.plaid_detailed } },
      await all(env.DB, 'SELECT pattern, category FROM rules'));
  // its own label comes back, unless that label was deleted in the meantime
  await env.DB.prepare(`UPDATE transactions SET payback_of = NULL, payback_was = NULL,
      label_id = (SELECT l.id FROM labels l WHERE l.id = ?), label_manual = CASE WHEN EXISTS (SELECT 1 FROM labels l WHERE l.id = ?) THEN ? ELSE 0 END,
      category = ?, user_category = ?, budget_date = ? WHERE id = ?`)
    .bind(was.label_id ?? null, was.label_id ?? null, was.label_manual ? 1 : 0, category, was.user_category ? 1 : 0, was.budget_date || null, z.id).run();
  return { ok: true, category };
});

// ---------- Split: one charge across categories ----------
// The split of a transaction or of the charge a piece belongs to: the charge and its pieces (none when it isn't
// split), the rest piece last. Each piece says how much has been paid back toward it.
async function splitView(env, parentId) {
  const [parent, pieces] = await Promise.all([
    first(env.DB, `SELECT ${CHARGE_COLS}, t.is_split, t.label_id, (SELECT l.name FROM labels l WHERE l.id = t.label_id) AS label, t.note,
        (SELECT x.date FROM transactions x WHERE x.refund_of = t.id) AS refunded_on ${CHARGE_FROM} WHERE t.id = ?`, parentId),
    all(env.DB, `SELECT t.id, t.split_of, t.category, t.amount, t.split_pct AS pct,
        (SELECT ROUND(-SUM(x.amount), 2) FROM transactions x WHERE x.payback_of = t.id) AS paid_back
      FROM transactions t WHERE t.split_of = ?`, parentId),
  ]);
  const ordered = pieces.map((p) => ({ ...p, rest: isRest(p) }))
    .sort((a, b) => a.rest - b.rest || pieceNo(a.id) - pieceNo(b.id));
  return { parent, pieces: ordered };
}

route('GET', '/api/transactions/:id/split', async (env, req, url, params) => splitView(env, (await splitParent(env.DB, params.id)).id));

// Split a transaction (or redo its split): { pieces: [{ category, amount } | { category, pct }] }, amounts in dollars
// as positive numbers, percents of the total. What they leave over stays in the charge's own category.
route('PUT', '/api/transactions/:id/split', async (env, req, url, params) => {
  const body = await req.json();
  const parent = await splitParent(env.DB, params.id);
  checkSplittable(parent);
  const plan = planSplit(Math.round(Math.abs(parent.amount) * 100), enteredFrom(body));
  await env.DB.batch([...(await splitStatements(env.DB, parent, plan)), ...paybackStatements(env.DB)]);
  return splitView(env, parent.id);
});

// Unsplit: back to one transaction in its own category; Zelles linked to a piece now pay back the whole charge
route('DELETE', '/api/transactions/:id/split', async (env, req, url, params) => {
  const parent = await splitParent(env.DB, params.id);
  if (!parent.is_split) throw badRequest('This transaction is not split');
  await env.DB.batch([...unsplitStatements(env.DB, parent.id), ...paybackStatements(env.DB)]);
  return { ok: true, id: parent.id };
});

// A transaction's trip or event label: { label_id } to put one on by hand, DELETE to take it off
// (that label then never tags it on its own again)
route('PUT', '/api/transactions/:id/label', async (env, req, url, params) => {
  const { label_id } = await req.json();
  await setTxLabel(env.DB, params.id, labelIdOf(label_id));
  return { ok: true };
});
route('DELETE', '/api/transactions/:id/label', async (env, req, url, params) => {
  await setTxLabel(env.DB, params.id, null);
  return { ok: true };
});

// ---------- Labels (trips and events) ----------
// { name, start_date, end_date (null = still going), exclude (keep out of budgets) }; saving tags the dates right away
route('GET', '/api/labels', (env) => listLabels(env.DB));
route('POST', '/api/labels', async (env, req) => saveLabel(env, null, await req.json()));
route('PATCH', '/api/labels/:id', async (env, req, url, params) => saveLabel(env, labelIdOf(params.id), await req.json()));
route('DELETE', '/api/labels/:id', async (env, req, url, params) => {
  await deleteLabel(env, labelIdOf(params.id));
  return { ok: true };
});

// A merchant's icon: Plaid's logo, the category icon on tile_color, or your own image link (icon_url)
route('PUT', '/api/merchant-logo', async (env, req) => {
  const { merchant, hide, color, image } = await req.json();
  if (!merchant) return json({ error: 'merchant is required' }, 400);
  const tile = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  let icon = null;
  if (image != null && image !== '') {
    let u;
    try { u = new URL(image); } catch { /* invalid */ }
    if (!u || u.protocol !== 'https:' || image.length > 500) return json({ error: 'Image link must start with https://' }, 400);
    icon = u.href;
  }
  await env.DB.prepare(
    `INSERT INTO merchant_prefs (merchant, hide_logo, tile_color, icon_url) VALUES (?, ?, ?, ?)
     ON CONFLICT(merchant) DO UPDATE SET hide_logo=excluded.hide_logo, tile_color=excluded.tile_color, icon_url=excluded.icon_url`,
  ).bind(merchant, hide ? 1 : 0, hide && !icon ? tile : null, icon).run();
  return { ok: true };
});

// ---------- Budgets ----------
route('GET', '/api/budgets', async (env, req, url) => ({
  categories: CATEGORIES.filter((c) => !NON_SPEND.includes(c)),
  // budgets and the groups inside them, so Activity can filter by "Living" or "Food"
  buckets: BUCKETS.map((b) => ({ key: b.key, color: b.color, cats: GROUPS.filter((g) => g.bucket === b.key).flatMap((g) => g.cats) })),
  groups: GROUPS.map((g) => ({ key: g.key, bucket: g.bucket, color: g.color, cats: g.cats })),
  // keys: 'bucket:Bills' and 'bucket:Living', plus 'cat:<category>' for a category with its own limit
  budgets: (await budgetsFor(env.DB, monthOfParam(url.searchParams) || monthOf(localDate(env)))).limits,
  averages: await categoryAverages(env, monthOfParam(url.searchParams)),
}));

// Save budgets. With { month }, they apply to that month and every later one until a later month has
// its own; without it, they replace the starting budgets.
route('PUT', '/api/budgets', async (env, req) => {
  const body = await req.json();
  if (body.month && !isMonth(body.month)) return json({ error: 'month must be YYYY-MM' }, 400);
  const month = body.month || null;
  const stmts = [];
  for (const [category, limit] of Object.entries(body)) {
    if (!BUDGET_KEYS.includes(category) && !CATEGORY_LIMIT_KEYS.includes(category) && category !== INCOME_KEY) continue;
    const n = Math.max(0, Number(limit) || 0);
    if (month) {
      stmts.push(env.DB.prepare('INSERT OR REPLACE INTO budget_months (month, category, monthly_limit) VALUES (?, ?, ?)').bind(month, category, n));
    } else {
      stmts.push(n > 0
        ? env.DB.prepare('INSERT OR REPLACE INTO budgets (category, monthly_limit) VALUES (?, ?)').bind(category, n)
        : env.DB.prepare('DELETE FROM budgets WHERE category=?').bind(category));
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { ok: true };
});

// ---------- Rules ----------
route('GET', '/api/rules', (env) => all(env.DB, 'SELECT id, pattern, category FROM rules ORDER BY pattern'));
route('DELETE', '/api/rules/:id', async (env, req, url, params) => {
  await env.DB.prepare('DELETE FROM rules WHERE id=?').bind(params.id).run();
  return { ok: true };
});

// ---------- Accounts ----------
route('GET', '/api/accounts', async (env) => ({
  items: await all(env.DB, 'SELECT item_id, institution, kind, status, last_error, last_sync, needs_consent FROM items ORDER BY institution'),
  // card statement details (Plaid Liabilities) ride along on credit accounts
  accounts: await all(env.DB, `SELECT a.account_id, a.item_id, a.name, a.official_name, a.mask, a.type, a.subtype, a.current, a.available, a.credit_limit, a.hidden, a.color,
      l.statement_balance, l.statement_date, l.minimum_payment, l.due_date, l.last_payment_amount, l.last_payment_date, l.is_overdue, l.apr
    FROM accounts a LEFT JOIN card_liabilities l ON l.account_id = a.account_id
    WHERE a.subtype IS NOT 'partner' ORDER BY a.type, a.name`), // not the virtual account for what your partner paid
  holdings: await all(env.DB, 'SELECT account_id, symbol, name, quantity, value FROM holdings ORDER BY value DESC'),
  netWorth: await netWorth(env.DB),
}));

route('PATCH', '/api/accounts/:id', async (env, req, url, params) => {
  const body = await req.json();
  const stmts = [];
  if ('hidden' in body) stmts.push(env.DB.prepare('UPDATE accounts SET hidden=? WHERE account_id=?').bind(body.hidden ? 1 : 0, params.id));
  // color: '#rrggbb' for your own card color, null to go back to the bank's look
  if ('color' in body) stmts.push(env.DB.prepare('UPDATE accounts SET color=? WHERE account_id=?').bind(hexColor(body.color), params.id));
  // card_product: which saved card this is (src/cards.js), null to match by name again
  if ('card_product' in body) {
    const id = CARD_CATALOG.some((c) => c.id === body.card_product) ? body.card_product : null;
    // A different product: the saved web lookup describes the old one, so drop it (the page looks the card up again)
    stmts.push(env.DB.prepare(`DELETE FROM card_perks WHERE account_id=?
      AND EXISTS (SELECT 1 FROM accounts WHERE account_id=? AND card_product IS NOT ?)`).bind(params.id, params.id, id));
    stmts.push(env.DB.prepare('UPDATE accounts SET card_product=? WHERE account_id=?').bind(id, params.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { ok: true };
});

// ---------- Which card? ----------
// Your cards with their saved perks, and every saved card (to fix a card that didn't match by name)
// plus the instant answers: best card per category, merchant-only bonuses and your merchants ranked (no AI call)
route('GET', '/api/cards', async (env) => {
  const cards = await yourCards(env.DB);
  return { cards, catalog: catalogChoices(), ...(await cardAnswers(env, cards)) };
});
// What the card you paid with earned on this charge, and the best of your cards for it (null when it doesn't apply)
route('GET', '/api/transactions/:id/rewards', async (env, req, url, { id }) => ({ rewards: await txRewards(env, id) }));
route('POST', '/api/cards/rank', async (env, req) => {
  const { purchase } = await req.json();
  try { return await rankCards(env, purchase); } catch (e) { return json({ error: e.message }, 400); }
});
// Look your cards' public benefits up on the web again (all of them, or { account_id } for one); takes up to a minute
route('POST', '/api/cards/refresh', async (env, req) => {
  const { account_id } = await req.json().catch(() => ({}));
  if (!env.OPENAI_API_KEY) return json({ error: 'Add OPENAI_API_KEY to look up card perks' }, 400);
  const report = await refreshPerks(env, { accountIds: account_id ? [account_id] : null });
  return { report, cards: await yourCards(env.DB) };
});

// ---------- Category colors ----------
// Only the categories you recolored; everything else keeps the app's built-in color
route('GET', '/api/category-colors', async (env) => Object.fromEntries(
  (await all(env.DB, 'SELECT category, color FROM category_colors')).map((r) => [r.category, r.color])));

route('PUT', '/api/category-colors', async (env, req) => {
  const { category, color } = await req.json();
  if (!CATEGORIES.includes(category)) return json({ error: 'Unknown category' }, 400);
  const hex = hexColor(color);
  await (hex
    ? env.DB.prepare('INSERT OR REPLACE INTO category_colors (category, color) VALUES (?, ?)').bind(category, hex)
    : env.DB.prepare('DELETE FROM category_colors WHERE category=?').bind(category)).run();
  return { ok: true };
});

// ---------- Sync ----------
const lastSyncOf = async (env) => (await first(env.DB, 'SELECT MAX(last_sync) AS t FROM items'))?.t || null;

// When the data was last pulled from the banks (every page's sidebar shows it)
route('GET', '/api/status', async (env) => ({ lastSync: await lastSyncOf(env) }));

route('POST', '/api/sync', async (env, req, url) => {
  const r = await syncAll(env, { maxPages: 3 });
  // make sure Plaid knows where to send news for each connection (only does anything once per connection)
  r.errors.push(...(await ensureWebhooks(env, url.origin).catch((e) => [`webhooks: ${e.message}`])));
  await checkAlerts(env, r.added).catch((e) => r.errors.push(`alerts: ${e.message}`));
  return { ok: true, added: r.added.length, errors: r.errors, lastSync: await lastSyncOf(env) };
});

// One page at a time, used for the first (large) history import.
route('POST', '/api/items/:id/sync', async (env, req, url, params) => {
  const item = await getItem(env, params.id);
  if (!item) return json({ error: 'Not found' }, 404);
  const r = await syncItem(env, item, { maxPages: 1 });
  const total = (await first(env.DB, 'SELECT COUNT(*) AS n FROM transactions WHERE item_id=?', item.item_id)).n;
  return { hasMore: r.hasMore, error: r.error || null, total };
});

// ---------- Plaid Link ----------
route('POST', '/api/link-token', async (env, req, url) => {
  // select: a reconnect you started yourself, which also lets you pick the accounts to share (a new card number)
  const { kind = 'banking', item_id, select } = await req.json().catch(() => ({}));
  // Keep the original Plaid user identifier for the existing owner's connections.
  let clientUserId = 'owner';
  if (env.USER_EMAIL && env.USER_EMAIL !== String(env.OWNER_EMAIL || '').trim().toLowerCase()) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.USER_EMAIL));
    clientUserId = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const body = { client_name: 'Budget', user: { client_user_id: clientUserId }, country_codes: ['US'], language: 'en' };
  if (webhookUrl(url.origin)) body.webhook = webhookUrl(url.origin);
  if (item_id) {
    const item = await getItem(env, item_id); // update mode: fix a broken connection, or allow more data
    if (!item) return json({ error: 'Not found' }, 404);
    body.access_token = item.access_token;
    // products this connection still needs your OK for: Link asks for it in the same flow
    const extra = (item.needs_consent || '').split(',').filter((p) => p === 'investments' || p === 'liabilities');
    if (extra.length) body.additional_consented_products = extra;
    if (select) body.update = { account_selection_enabled: true };
  } else if (kind === 'investments') {
    body.products = ['investments'];
  } else {
    body.products = ['transactions'];
    body.transactions = { days_requested: 730 };
  }
  return { link_token: (await plaid(env, '/link/token/create', body)).link_token };
});

async function addItem(env, { item_id, access_token, institution, kind }) {
  await env.DB.prepare(
    `INSERT INTO items (item_id, access_token, institution, kind, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT(item_id) DO UPDATE SET access_token=excluded.access_token, institution=excluded.institution, kind=excluded.kind, status='ok'`,
  ).bind(item_id, access_token, institution, kind === 'investments' ? 'investments' : 'banking', nowIso()).run();
}

route('POST', '/api/exchange', async (env, req) => {
  const { public_token, institution, kind } = await req.json();
  const r = await plaid(env, '/item/public_token/exchange', { public_token });
  await addItem(env, { item_id: r.item_id, access_token: r.access_token, institution, kind });
  return { item_id: r.item_id };
});

// After fixing a connection in update mode
route('POST', '/api/items/:id/fixed', async (env, req, url, params) => {
  await env.DB.prepare("UPDATE items SET status='ok', last_error=NULL WHERE item_id=?").bind(params.id).run();
  // anything you just allowed (investments, card due dates) comes in right away
  const item = await getItem(env, params.id);
  if (item) await refreshExtras(env, item, { force: true });
  return { ok: true, needs: (await getItem(env, params.id))?.needs_consent || null };
});

// Bring in connections you already made (e.g. from the link test) without using new Plaid slots.
route('POST', '/api/admin/import-items', async (env, req) => {
  const { items } = await req.json();
  if (!Array.isArray(items)) return json({ error: 'items must be a list' }, 400);
  for (const it of items) await addItem(env, it);
  return { ok: true, imported: items.length };
});

// ---------- Settings / email ----------
route('GET', '/api/settings', async (env) => ({
  settings: await getSettings(env.DB),
  email: { configured: Boolean(env.RESEND_API_KEY && env.ALERT_EMAIL), to: env.ALERT_EMAIL || null },
  plaidEnv: env.PLAID_ENV,
}));

// Also your partner for shared expenses (partnerName, partnerZelleNames, partnerSince; an empty name stops
// tracking): saving them reruns the settle-up rule on her Zelles (src/shared.js savePartner)
route('PUT', '/api/settings', async (env, req) => {
  const body = await req.json();
  const stmts = Object.entries(body).filter(([k]) => k in DEFAULT_SETTINGS)
    .map(([k, v]) => env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, String(v)));
  await batchChunks(env.DB, stmts);
  if (PARTNER_KEYS.some((k) => k in body)) return { ok: true, ...(await savePartner(env.DB, body)) };
  return { ok: true };
});

// ---------- Shared expenses with your partner ----------
// Household membership is separate from the original single-user partner tracker.
// A household requires a verified identity; the password and agent token identify
// only the legacy owner and cannot establish that identity.
const householdIdentity = (env) => {
  if (!env.USER_EMAIL || !env.VERIFIED_USER) throw Object.assign(new Error('Households require an email-based sign-in and OWNER_EMAIL configuration'), { status: 403 });
  return env.USER_EMAIL;
};
route('GET', '/api/household', async (env) => {
  const email = householdIdentity(env);
  return { ...(await householdViewForEnv(env)), me: email };
});
route('POST', '/api/household', async (env, req) => createHousehold(env.HOUSEHOLD_DB, householdIdentity(env), await req.json()));
route('POST', '/api/household/invitations', async (env, req) => {
  const body = await req.json();
  const available = [env.OWNER_EMAIL, env.PARTNER_EMAIL].filter(Boolean).map((s) => s.trim().toLowerCase());
  if (!available.includes(String(body.email || '').trim().toLowerCase())) return json({ error: 'This email does not have a personal database configured' }, 400);
  return inviteMember(env.HOUSEHOLD_DB, householdIdentity(env), body);
});
route('POST', '/api/household/invitations/:id/accept', (env, req, url, { id }) => acceptInvitation(env.HOUSEHOLD_DB, householdIdentity(env), id));
route('POST', '/api/household/expenses', async (env, req) => {
  householdIdentity(env);
  return shareTransaction(env, await req.json());
});
route('DELETE', '/api/household/expenses/:id', (env, req, url, { id }) => deleteExpense(env.HOUSEHOLD_DB, householdIdentity(env), id));
route('POST', '/api/household/settlements', async (env, req) => createSettlement(env.HOUSEHOLD_DB, householdIdentity(env), await req.json()));
route('DELETE', '/api/household/settlements/:id', (env, req, url, { id }) => deleteSettlement(env.HOUSEHOLD_DB, householdIdentity(env), id));
// The balance (positive = she owes you) and the latest 100 things that moved it; "she paid" entries:
// { amount (what she paid), note, category, date, pct (your share, default 50) }
route('GET', '/api/shared', (env) => sharedView(env.DB));
route('POST', '/api/shared/entries', async (env, req) => addEntry(env.DB, await req.json()));
route('PATCH', '/api/shared/entries/:id', async (env, req, url, params) => updateEntry(env.DB, params.id, await req.json()));
route('DELETE', '/api/shared/entries/:id', (env, req, url, params) => deleteEntry(env.DB, params.id));

// ---------- Phone notifications (Web Push, src/push.js) ----------
// The public key a device subscribes with; this device's subscription; a test; the nightly check-in now
route('GET', '/api/push', async (env) => ({ publicKey: (await vapidKeys(env.DB)).publicKey }));
route('POST', '/api/push/devices', async (env, req, url) => savePushDevice(env.DB, await req.json(), url.origin));
route('DELETE', '/api/push/devices', async (env, req) => {
  const { endpoint } = await req.json();
  await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(String(endpoint || '')).run();
  return { ok: true };
});
route('POST', '/api/push/test', async (env, req) => {
  const { endpoint } = await req.json().catch(() => ({}));
  const devices = endpoint ? await all(env.DB, 'SELECT endpoint, p256dh, auth, origin FROM push_subs WHERE endpoint = ?', endpoint) : null;
  if (devices && !devices.length) return json({ error: 'This device is not signed up for notifications' }, 400);
  const r = await sendPush(env, { title: 'Notifications are on', body: 'Budget can reach you here.', url: '/settings', tag: 'test' }, devices);
  return r.sent ? { ok: true, ...r } : json({ error: 'The notification was not accepted. Turn notifications off and on again.' }, 502);
});
route('POST', '/api/push/nightly', async (env) => (await nightlyCheckIn(env, await getSettings(env.DB), { force: true })) || json({ error: 'No device has notifications on' }, 400));

route('POST', '/api/test-email', async (env) => {
  const r = await sendEmail(env, 'Test email from Budget', '<p>Email alerts are working.</p>');
  return r.skipped ? json({ error: env.ALERT_EMAIL ? 'Email is not set up: add the RESEND_API_KEY secret' : 'Email is not set up: RESEND_API_KEY and ALERT_EMAIL are missing' }, 400) : { ok: true };
});

route('POST', '/api/send-summary', async (env, req) => {
  const { kind = 'weekly' } = await req.json().catch(() => ({}));
  await env.DB.prepare('DELETE FROM alerts_sent WHERE key=?').bind(`${kind}:${localDate(env)}`).run();
  return sendSummary(env, kind);
});

// Plaid's public logos, served from this app so the page can read their pixels
// (to tell full-bleed app icons from logos that need a white tile). Only these public hosts,
// so no password is needed (images can't send one).
const LOGO_HOSTS = { m: 'plaid-merchant-logos.plaid.com', c: 'plaid-counterparty-logos.plaid.com' };
async function merchantLogo(url, req) {
  const m = url.pathname.match(/^\/api\/logo\/([mc])\/([\w.-]+\.(?:png|jpg|jpeg|webp))$/i);
  if (req.method !== 'GET' || !m) return json({ error: 'Not found' }, 404);
  const upstream = await fetch(`https://${LOGO_HOSTS[m[1]]}/${m[2]}`, { cf: { cacheEverything: true, cacheTtl: 604800 } });
  if (!upstream.ok) return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
  return new Response(upstream.body, {
    headers: { 'content-type': upstream.headers.get('content-type') || 'image/png', 'cache-control': 'public, max-age=604800' },
  });
}

// ---------- Entry points ----------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/auth/')) return handleAuth(req, env, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (url.pathname === '/api/ping') return json({ ok: true, plaidEnv: env.PLAID_ENV });
    if (url.pathname.startsWith('/api/logo/')) return merchantLogo(url, req);
    if (url.pathname === '/api/plaid/webhook' && req.method === 'POST') {
      try {
        const people = personalEnvironments(env);
        for (const person of people) { await assertDatabaseOwner(person); await ensureSchema(person.DB); }
        return plaidWebhook(req, env, ctx, people);
      } catch (err) { console.error(err); return json({ error: 'Personal database configuration is invalid' }, 503); }
    }
    // the session is a cookie, so refuse changes sent from another site's page
    const origin = req.headers.get('Origin');
    if (!['GET', 'HEAD'].includes(req.method) && origin && origin !== url.origin) return json({ error: 'Cross-site request refused' }, 403);
    const agent = await agentToken(req, env);
    const identity = agent ? { legacyOwner: true } : await identityFor(req, env);
    if (!identity) {
      return oidcEnabled(env) ? json({ error: 'Sign in', login: 'oidc' }, 401) : json({ error: 'Wrong password', login: 'password' }, 401);
    }
    try {
      const people = personalEnvironments(env);
      const selected = personalEnvironment(env, identity.email, identity.legacyOwner);
      if (!selected) return json({ error: 'No personal database is configured for this account' }, 403);
      await assertDatabaseOwner(people[0]);
      env = selected;
      env.VERIFIED_USER = Boolean(identity.email);
      if (env.USER_EMAIL !== people[0].USER_EMAIL) await assertDatabaseOwner(env);
      await ensureSchema(env.DB);
    } catch (err) { console.error(err); return json({ error: 'Personal database configuration is invalid' }, 503); }

    // a body that isn't a JSON object is the caller's mistake (400), not a server error
    const readJson = req.json.bind(req);
    req.json = () => readJson().catch(() => null).then((b) => {
      if (b && typeof b === 'object') return b;
      throw Object.assign(new Error('Request body must be a JSON object'), { status: 400 });
    });

    for (const r of routes) {
      const m = req.method === r.method && url.pathname.match(r.re);
      if (!m) continue;
      if (agent && !AGENT_ROUTES.has(`${r.method} ${r.pattern}`)) return json({ error: 'Not available to the agent token' }, 403);
      if (agent && req.method !== 'GET') console.log('agent', req.method, url.pathname);
      try {
        const out = await r.handler(env, req, url, m.groups || {});
        return out instanceof Response ? out : json(out);
      } catch (err) {
        console.error(err);
        return json({ error: err.message }, err.status || 500);
      }
    }
    return json({ error: 'Not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      for (const person of personalEnvironments(env)) {
      env = person;
      await assertDatabaseOwner(env);
      await ensureSchema(env.DB);
      // the hourly run syncs every other hour (as the old 2-hour cron did; 13:00 has its own run) and checks
      // whether it's time for the nightly check-in on your phone
      const hourly = event.cron === '0 * * * *';
      if (!hourly || new Date(event.scheduledTime).getUTCHours() % 2 === 0) {
        const r = await syncAll(env, { maxPages: 3 });
        if (r.errors.length) console.log('sync errors', r.errors);
        await checkAlerts(env, r.added).catch((e) => console.error('alerts', e));
      }
      if (hourly) await nightlyCheckIn(env, await getSettings(env.DB)).catch((e) => console.error('nightly', e));
      if (event.cron === '0 13 * * *') {
        const s = await getSettings(env.DB);
        if (s.dailyDigest === '1') await sendSummary(env, 'daily').catch((e) => console.error('daily', e));
        if (s.weeklySummary === '1' && isMondayLocal(env)) await sendSummary(env, 'weekly').catch((e) => console.error('weekly', e));
        // Card perks: look up any card not checked in the last 30 days (new cards get their first lookup here too)
        if (env.OPENAI_API_KEY) await refreshPerks(env, { onlyStale: true }).catch((e) => console.error('card perks', e));
      }
      }
    })());
  },
};
