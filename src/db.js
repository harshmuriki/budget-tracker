import { cleanName } from './names.js';
import { categorize, countsInFromMemo, P2P } from './categories.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS items (
    item_id TEXT PRIMARY KEY, access_token TEXT NOT NULL, institution TEXT, kind TEXT DEFAULT 'banking',
    cursor TEXT, status TEXT DEFAULT 'ok', last_error TEXT, last_sync TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS accounts (
    account_id TEXT PRIMARY KEY, item_id TEXT, name TEXT, official_name TEXT, mask TEXT, type TEXT, subtype TEXT,
    current REAL, available REAL, credit_limit REAL, hidden INTEGER DEFAULT 0, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY, account_id TEXT, item_id TEXT, date TEXT, name TEXT, merchant TEXT,
    amount REAL, category TEXT, plaid_category TEXT, plaid_detailed TEXT, pending INTEGER DEFAULT 0,
    pending_id TEXT, logo TEXT, user_category INTEGER DEFAULT 0, created_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS tx_date ON transactions(date)`,
  `CREATE INDEX IF NOT EXISTS tx_account ON transactions(account_id)`,
  // For pairing (src/sync.js pairTransactions): one account's rows in a date window
  `CREATE INDEX IF NOT EXISTS tx_account_date ON transactions(account_id, date)`,
  // A connection's row count (the first-sync progress in /api/items/:id/sync)
  `CREATE INDEX IF NOT EXISTS tx_item ON transactions(item_id)`,
  `CREATE TABLE IF NOT EXISTS holdings (
    account_id TEXT, security_id TEXT, symbol TEXT, name TEXT, quantity REAL, value REAL,
    PRIMARY KEY (account_id, security_id))`,
  // Investment history from the brokerage (buys, sells, deposits, dividends) and the securities involved
  `CREATE TABLE IF NOT EXISTS inv_transactions (
    id TEXT PRIMARY KEY, item_id TEXT, account_id TEXT, security_id TEXT, date TEXT, name TEXT,
    type TEXT, subtype TEXT, amount REAL, quantity REAL, price REAL)`,
  `CREATE INDEX IF NOT EXISTS inv_date ON inv_transactions(date)`,
  `CREATE INDEX IF NOT EXISTS inv_item ON inv_transactions(item_id)`, // has this connection any history yet
  // Daily closing prices for held tickers (for the value-over-time chart)
  `CREATE TABLE IF NOT EXISTS prices (ticker TEXT NOT NULL, date TEXT NOT NULL, close REAL, PRIMARY KEY (ticker, date))`,
  `CREATE TABLE IF NOT EXISTS securities (
    security_id TEXT PRIMARY KEY, ticker TEXT, name TEXT, type TEXT, close_price REAL, close_price_as_of TEXT, is_cash INTEGER DEFAULT 0)`,
  // The starting budgets, used for any month before you set one for a specific month
  `CREATE TABLE IF NOT EXISTS budgets (category TEXT PRIMARY KEY, monthly_limit REAL)`,
  // Budgets set for a month: they apply to that month and every later one, until a later month has its own.
  // monthly_limit 0 means "no budget" from that month on.
  `CREATE TABLE IF NOT EXISTS budget_months (month TEXT NOT NULL, category TEXT NOT NULL, monthly_limit REAL, PRIMARY KEY (month, category))`,
  `CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, pattern TEXT UNIQUE, category TEXT)`,
  `CREATE TABLE IF NOT EXISTS alerts_sent (key TEXT PRIMARY KEY, sent_at TEXT)`,
  // Web Push (src/push.js): the app's VAPID key pair (one row) and each device with notifications on
  `CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_jwk TEXT NOT NULL, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, origin TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  // Per-merchant display choices: Plaid's logo, the category icon on a chosen tile color, or your own icon image
  `CREATE TABLE IF NOT EXISTS merchant_prefs (merchant TEXT PRIMARY KEY COLLATE NOCASE, hide_logo INTEGER DEFAULT 0, tile_color TEXT)`,
  // Colors you picked for categories, in place of the built-in ones
  `CREATE TABLE IF NOT EXISTS category_colors (category TEXT PRIMARY KEY, color TEXT NOT NULL)`,
  // Merchants you marked "Not recurring": the Recurring page never lists them
  `CREATE TABLE IF NOT EXISTS recurring_hidden (merchant TEXT PRIMARY KEY COLLATE NOCASE, hidden_at TEXT)`,
  // Merchants you marked recurring by hand (a bill too irregular or too new to be found): listed as monthly
  `CREATE TABLE IF NOT EXISTS recurring_pinned (merchant TEXT PRIMARY KEY COLLATE NOCASE, pinned_at TEXT)`,
  // Plaid's own recurring-charge streams (/transactions/recurring/get), outflows only; replaced per item on refresh
  `CREATE TABLE IF NOT EXISTS plaid_streams (
    stream_id TEXT PRIMARY KEY, item_id TEXT, account_id TEXT, merchant TEXT, frequency TEXT, avg_amount REAL, last_amount REAL,
    first_date TEXT, last_date TEXT, next_date TEXT, is_active INTEGER, status TEXT, txn_id TEXT, updated_at TEXT)`,
  // Credit card statement details from Plaid Liabilities (due date, minimum payment, statement balance)
  `CREATE TABLE IF NOT EXISTS card_liabilities (
    account_id TEXT PRIMARY KEY, item_id TEXT, statement_balance REAL, statement_date TEXT, minimum_payment REAL, due_date TEXT,
    last_payment_amount REAL, last_payment_date TEXT, is_overdue INTEGER, apr REAL, updated_at TEXT)`,
  // Each card's public benefits as looked up on the web (src/research.js): JSON in data, NULL until a lookup succeeds
  `CREATE TABLE IF NOT EXISTS card_perks (account_id TEXT PRIMARY KEY, data TEXT, fetched_at TEXT, error TEXT)`,
  // Whose Zelles paid back which merchant's charge (rent from a roommate): their next Zelle suggests that merchant
  // first. sender is the name in the Zelle's description; since is the latest Zelle you linked from them.
  `CREATE TABLE IF NOT EXISTS payback_memory (sender TEXT PRIMARY KEY COLLATE NOCASE, merchant TEXT NOT NULL, since TEXT)`,
  // Trip and event labels: spending from start_date to end_date (NULL = still going) is tagged with it
  // (src/labels.js). exclude=1 keeps its transactions out of every spending total (NOT_EXCLUDED).
  `CREATE TABLE IF NOT EXISTS labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, start_date TEXT NOT NULL, end_date TEXT,
    exclude INTEGER DEFAULT 0, created_at TEXT)`,
  // Transactions you took a label off: that label never tags them again on its own
  `CREATE TABLE IF NOT EXISTS label_removed (label_id INTEGER NOT NULL, tx_id TEXT NOT NULL, PRIMARY KEY (label_id, tx_id))`,
  `CREATE INDEX IF NOT EXISTS label_removed_tx ON label_removed(tx_id)`, // carried from a pending charge to its posted one
];
// Columns added after a table first shipped
const MIGRATIONS = [
  'ALTER TABLE merchant_prefs ADD COLUMN tile_color TEXT',
  'ALTER TABLE merchant_prefs ADD COLUMN icon_url TEXT', // your own icon image for a merchant
  // The day a transaction counts on for budgets, when that's not the day it happened
  // (a roommate's rent share for December that arrives in November). NULL = its own date.
  'ALTER TABLE transactions ADD COLUMN budget_date TEXT',
  'ALTER TABLE accounts ADD COLUMN color TEXT', // a color you picked for the card, NULL = its bank's look
  // Plaid products this connection still needs your OK for (comma list: investments, liabilities); granted in Link update mode
  'ALTER TABLE items ADD COLUMN needs_consent TEXT',
  // products the bank doesn't offer for this connection (comma list), so they aren't asked for again
  'ALTER TABLE items ADD COLUMN extras_skip TEXT',
  'ALTER TABLE items ADD COLUMN extras_at TEXT', // when recurring streams / liabilities / investments were last fetched
  'ALTER TABLE items ADD COLUMN webhook TEXT', // the webhook URL Plaid has for this connection
  // Which saved card (src/cards.js) an account is, when its name doesn't match on its own. NULL = match by name.
  'ALTER TABLE accounts ADD COLUMN card_product TEXT',
  // On a payment that pays off one charge right away (Bilt rent: the rent charge and the bank payment for it,
  // same card, same day): that charge's id. The payment then counts as a Transfer and Activity shows the pair as one row.
  'ALTER TABLE transactions ADD COLUMN paid_for TEXT',
  // On a refund: the id of the charge it gives back in full. Both keep their category, and spending totals
  // leave both out (NOT_REFUNDED); Activity shows them as one struck-through charge marked refunded.
  'ALTER TABLE transactions ADD COLUMN refund_of TEXT',
  // On a bank account's money out that pays one of your cards: the id of the payment it shows up as on the card.
  // It's then a Transfer, even when the bank's description looks like spending ("BILT CARD HOUSING").
  'ALTER TABLE transactions ADD COLUMN funds TEXT',
  // When a card's perks were last looked up, worked or not: a failed lookup waits a week before the daily job retries it
  'ALTER TABLE card_perks ADD COLUMN tried_at TEXT',
  // Who already claimed a charge, looked up by index during pairing (here, after the columns exist)
  'CREATE INDEX IF NOT EXISTS tx_paid_for ON transactions(paid_for) WHERE paid_for IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS tx_refund_of ON transactions(refund_of) WHERE refund_of IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS tx_funds ON transactions(funds) WHERE funds IS NOT NULL',
  // On a Zelle or Venmo someone sent you: the id of the charge it pays back (you link it from its sheet). The Zelle
  // then takes the charge's category and month, so the charge counts net of it ($120 dinner - $60 = $60 Dining).
  'ALTER TABLE transactions ADD COLUMN payback_of TEXT',
  // ...and what it was before linking (JSON: category, user_category, budget_date), put back when it's unlinked
  'ALTER TABLE transactions ADD COLUMN payback_was TEXT',
  'CREATE INDEX IF NOT EXISTS tx_payback_of ON transactions(payback_of) WHERE payback_of IS NOT NULL',
  // The trip or event label on a transaction (labels.id), NULL = none; label_manual=1 when you added it yourself,
  // so changing the label's dates doesn't take it off
  'ALTER TABLE transactions ADD COLUMN label_id INTEGER',
  'ALTER TABLE transactions ADD COLUMN label_manual INTEGER DEFAULT 0',
  'CREATE INDEX IF NOT EXISTS tx_label ON transactions(label_id) WHERE label_id IS NOT NULL',
  // A charge split across categories (src/split.js): each piece is a row with split_of = the charge's id and its
  // own category and amount (split_pct when entered as a percent of the total); the charge itself gets
  // is_split=1 and counts nowhere, the pieces count instead (NOT_REFUNDED)
  'ALTER TABLE transactions ADD COLUMN split_of TEXT',
  'ALTER TABLE transactions ADD COLUMN split_pct REAL',
  'ALTER TABLE transactions ADD COLUMN is_split INTEGER DEFAULT 0',
  // ...and on the charge, its user_category from before it was first split, put back when it's unsplit
  'ALTER TABLE transactions ADD COLUMN split_was INTEGER',
  'CREATE INDEX IF NOT EXISTS tx_split_of ON transactions(split_of) WHERE split_of IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS tx_is_split ON transactions(is_split) WHERE is_split = 1', // the few split charges, without a scan
  // Shared expenses with your partner (src/shared.js). A "she paid" entry is two rows on the virtual account
  // 'partner' with the same shared_entry: your share in a spending category (id shared-<uuid>-me, with
  // shared_paid = what she paid in all and split_pct = your share of it) and minus your share in Shared (-her)
  'ALTER TABLE transactions ADD COLUMN shared_entry TEXT',
  'ALTER TABLE transactions ADD COLUMN shared_paid REAL',
  'ALTER TABLE transactions ADD COLUMN note TEXT', // your own note; a split charge's lives on the charge
  'ALTER TABLE transactions ADD COLUMN mcc TEXT', // merchant category code from Plaid (card charges), for card rewards
  'CREATE INDEX IF NOT EXISTS tx_shared_entry ON transactions(shared_entry) WHERE shared_entry IS NOT NULL',
  // The few Shared rows by date: the balance with your partner and its history read only these
  "CREATE INDEX IF NOT EXISTS tx_shared ON transactions(date) WHERE category = 'Shared'",
];

// A color from the browser: '#rrggbb' or nothing
export const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

// The date a transaction counts on for budgets and spending totals (table aliased t)
export const COUNT_DATE = 'COALESCE(t.budget_date, t.date)';

// A charge split across categories (src/split.js) counts through its pieces, never itself (table aliased t)
export const NOT_SPLIT = 't.is_split IS NOT 1';

// Leaves out a refund of a whole charge and the charge it refunds (table aliased t): the pair cancels
// out, so neither counts in any spending total, whichever months they fall in. Both halves use tx_refund_of;
// the pieces of a split charge drop out with it (COALESCE: a piece checks its parent). Also leaves out a
// split charge itself (NOT_SPLIT), so every spending total counts its pieces instead.
export const NOT_REFUNDED = `t.refund_of IS NULL AND ${NOT_SPLIT} AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.refund_of = COALESCE(t.split_of, t.id))`;

// Leaves out transactions whose label is set to "Keep out of budgets" (table aliased t), like a hidden
// transaction. The subquery doesn't depend on t, so SQLite reads the small labels table once per query.
export const NOT_EXCLUDED = '(t.label_id IS NULL OR t.label_id NOT IN (SELECT id FROM labels WHERE exclude = 1))';

// Logo to show for a transaction row aliased t, honoring merchant_prefs (join aliased p)
export const LOGO_SQL = `CASE WHEN p.hide_logo=1 THEN NULL ELSE t.logo END`;
export const TILE_SQL = `p.tile_color`;
export const PREFS_JOIN = `LEFT JOIN merchant_prefs p ON p.merchant = t.merchant`;

// Monthly budgets a new install starts with
export const DEFAULT_BUDGETS = { 'bucket:Bills': 1500, 'bucket:Living': 1000 };
// Expected monthly income, stored alongside the budgets (it carries forward per month the same way)
export const INCOME_KEY = 'income';
export const DEFAULT_INCOME = 3000; // change it on the Budgets page

/**
 * The budgets in effect for a month: the latest month-specific value at or before it,
 * else the starting budget. since[key] is the month that value was set for (null = starting budget).
 */
export async function budgetsFor(db, month) {
  const base = await all(db, 'SELECT category, monthly_limit FROM budgets');
  const set = await all(db,
    `SELECT bm.category, bm.monthly_limit, bm.month FROM budget_months bm
     WHERE bm.month = (SELECT MAX(month) FROM budget_months WHERE category = bm.category AND month <= ?)`, month);
  const limits = {};
  const since = {};
  for (const b of base) { limits[b.category] = b.monthly_limit; since[b.category] = null; }
  for (const b of set) { limits[b.category] = b.monthly_limit; since[b.category] = b.month; }
  for (const k of Object.keys(limits)) if (!(limits[k] > 0)) delete limits[k];
  return { limits, since };
}

const ready = new WeakSet();
export async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  for (const m of MIGRATIONS) {
    try { await db.prepare(m).run(); } catch { /* already applied */ }
  }
  // Starting budgets, set once; after that only what you save on the Budgets page counts
  const seeded = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('budgetsSeeded', '1')").run();
  if (seeded.meta.changes) {
    await db.batch(Object.entries(DEFAULT_BUDGETS).map(([k, v]) =>
      db.prepare('INSERT OR IGNORE INTO budgets (category, monthly_limit) VALUES (?, ?)').bind(k, v)));
  }
  // Starting expected income, set once (added after budgets shipped, so it has its own flag)
  const incomeSeeded = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('incomeSeeded', '1')").run();
  if (incomeSeeded.meta.changes) {
    await db.prepare('INSERT OR IGNORE INTO budgets (category, monthly_limit) VALUES (?, ?)').bind(INCOME_KEY, DEFAULT_INCOME).run();
  }
  // Once: wires synced before names were cleaned still carry the raw bank text as their name
  // (a flag, as this reads every transaction and ran on every Worker start; new wires are named at sync)
  const wireNames = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('wireNames', '1')").run();
  const wires = wireNames.meta.changes ? await all(db, "SELECT id, name FROM transactions WHERE merchant LIKE 'WIRE TYPE:%'") : [];
  if (wires.length) await batchChunks(db, wires.map((w) => db.prepare('UPDATE transactions SET merchant=? WHERE id=?').bind(cleanName(w.name), w.id)));
  // Once: transfers that are really spending (Zelle, Venmo, cash) moved out of Transfer.
  // Categories you picked yourself stay as they are.
  const split = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('transfersSplit', '1')").run();
  if (split.meta.changes) {
    const rules = await all(db, 'SELECT pattern, category FROM rules');
    const rows = await all(db, "SELECT id, name, merchant, plaid_category, plaid_detailed FROM transactions WHERE category='Transfer' AND user_category=0");
    const moves = rows
      .map((r) => [r.id, categorize({ name: r.name, merchant: r.merchant, personal_finance_category: { primary: r.plaid_category, detailed: r.plaid_detailed } }, rules)])
      .filter(([, c]) => c !== 'Transfer');
    if (moves.length) await batchChunks(db, moves.map(([id, c]) => db.prepare('UPDATE transactions SET category=? WHERE id=?').bind(c, id)));
  }
  // Once: Zelle notes sort roommates' shares of rent and bills into Bills, and a note naming
  // a whole month ("12.01.26 - 12.31.26 Rent") makes the payment count in that month
  // (run again as memoRules2 once notes after "REF #", the Wells Fargo format, were understood)
  const memos = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('memoRules2', '1')").run();
  if (memos.meta.changes) {
    const rules = await all(db, 'SELECT pattern, category FROM rules');
    const rows = await all(db, `SELECT id, date, name, merchant, category, user_category, budget_date, plaid_category, plaid_detailed
      FROM transactions WHERE name LIKE '% for "%' OR name LIKE '%REF #%'`);
    const stmts = [];
    for (const r of rows) {
      if (!r.user_category && r.category === P2P) {
        const c = categorize({ name: r.name, merchant: r.merchant, personal_finance_category: { primary: r.plaid_category, detailed: r.plaid_detailed } }, rules);
        if (c !== r.category) stmts.push(db.prepare('UPDATE transactions SET category=? WHERE id=?').bind(c, r.id));
      }
      const on = !r.budget_date && countsInFromMemo(r.name, r.date);
      if (on) stmts.push(db.prepare('UPDATE transactions SET budget_date=? WHERE id=?').bind(on, r.id));
    }
    if (stmts.length) await batchChunks(db, stmts);
  }
  // Once: gas, parking, tolls and car service move into the Car category.
  // Only rows that would now be Car move; categories you picked yourself stay as they are.
  const car = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('carCategory', '1')").run();
  if (car.meta.changes) {
    const rules = await all(db, 'SELECT pattern, category FROM rules');
    const rows = await all(db, `SELECT id, name, merchant, plaid_category, plaid_detailed FROM transactions
      WHERE user_category=0 AND (plaid_category='TRANSPORTATION' OR plaid_detailed='GENERAL_SERVICES_AUTOMOTIVE')`);
    const moves = rows.filter((r) => categorize({ name: r.name, merchant: r.merchant,
      personal_finance_category: { primary: r.plaid_category, detailed: r.plaid_detailed } }, rules) === 'Car');
    if (moves.length) await batchChunks(db, moves.map((r) => db.prepare("UPDATE transactions SET category='Car' WHERE id=?").bind(r.id)));
  }
  // Once: car insurance moved into Car by the first version of that pass goes back to Bills & Utilities
  const insurance = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('carInsuranceBills', '1')").run();
  if (insurance.meta.changes) {
    await db.prepare(`UPDATE transactions SET category='Bills & Utilities'
      WHERE category='Car' AND user_category=0 AND plaid_detailed='GENERAL_SERVICES_INSURANCE'`).run();
  }
  ready.add(db);
}

export const DEFAULT_SETTINGS = {
  largeTxThreshold: '200',
  budgetAlerts: '1',
  largeTxAlerts: '1',
  dailyDigest: '0',
  weeklySummary: '1',
  dueAlerts: '1', // email 3 days before a card payment is due (needs Plaid Liabilities)
  // phone notifications (src/push.js), on devices that turned them on
  pushNightly: '1', // the nightly check-in: today's charges
  nightlyHour: '22', // its local hour, 0–23
  pushLarge: '1',
  pushBudget: '1',
};

// Your partner for shared expenses (src/shared.js), kept here and never in code: the name the app shows,
// the name(s) her Zelles carry (comma-separated) and the day the balance starts. No name = not tracking.
export const PARTNER_KEYS = ['partnerName', 'partnerZelleNames', 'partnerSince'];

export async function getSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) s[r.key] = r.value;
  return s;
}

export async function all(db, sql, ...args) {
  return (await db.prepare(sql).bind(...args).all()).results;
}

export async function first(db, sql, ...args) {
  return db.prepare(sql).bind(...args).first();
}

export async function batchChunks(db, stmts, size = 50) {
  for (let i = 0; i < stmts.length; i += size) await db.batch(stmts.slice(i, i + size));
}

export const nowIso = () => new Date().toISOString();

// Dates in the user's timezone
export function localDate(env, d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export const monthOf = (date) => date.slice(0, 7);
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
