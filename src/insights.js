import { all, first, localDate, monthOf, addMonths, daysInMonth, budgetsFor, LOGO_SQL, PREFS_JOIN, COUNT_DATE, NOT_REFUNDED, NOT_EXCLUDED, NOT_SPLIT } from './db.js';
import { NON_SPEND, NON_SPEND_SQL, GROUPS, BUCKETS, allocate } from './categories.js';
import { partnerOf, sharedBalance } from './shared.js';
import { householdBudgetAdjustments } from './household-budget.js';

// Spending = card/bank transactions on visible accounts, excluding income and transfers.
// Spending is dated by COUNT_DATE, so a payment you moved to another month counts there.
// A fully refunded charge and its refund count nowhere, as on Activity, nor does a label kept out of budgets.
// A split charge counts through its pieces, each in its own category (NOT_REFUNDED leaves the charge out).
const SPEND_WHERE = `a.hidden=0 AND a.type IN ('credit','depository') AND t.category NOT IN (${NON_SPEND.map(() => '?').join(',')}) AND ${NOT_REFUNDED} AND ${NOT_EXCLUDED}`;

export async function spendByCategory(db, fromDate, toDate, env = null) {
  // the t.date window (a budget month is never more than 2 months from the date) lets the date index do the work
  const rows = await all(db,
    `SELECT t.category, ROUND(SUM(t.amount), 2) AS spent, COUNT(*) AS n
     FROM transactions t JOIN accounts a ON a.account_id=t.account_id
     WHERE ${SPEND_WHERE} AND ${COUNT_DATE} >= ? AND ${COUNT_DATE} <= ? AND t.date >= ? AND t.date <= ?
     GROUP BY t.category ORDER BY spent DESC`,
    ...NON_SPEND, fromDate, toDate, `${addMonths(monthOf(fromDate), -3)}-01`, `${addMonths(monthOf(toDate), 3)}-31`);
  if (!env) return rows;
  const adjustments = await householdBudgetAdjustments(env, fromDate, toDate);
  const byCategory = new Map(rows.map(row => [row.category, row]));
  for (const adjustment of adjustments) {
    const row = byCategory.get(adjustment.category) || { category: adjustment.category, spent: 0, n: 0 };
    row.spent = Math.round((row.spent + adjustment.amountCents / 100) * 100) / 100;
    byCategory.set(row.category, row);
  }
  return [...byCategory.values()].sort((a, b) => b.spent - a.spent);
}

// The Living budget's categories: the Overview's trend follows day-to-day spending, not bills
const LIVING_CATS = GROUPS.filter((g) => g.bucket === 'Living').flatMap((g) => g.cats);

/** Running total of Living spending through the month, one value per day */
async function dailyLiving(env, month) {
  const db = env.DB;
  const rows = await all(db,
    `SELECT ${COUNT_DATE} AS date, SUM(t.amount) AS spent FROM transactions t JOIN accounts a ON a.account_id=t.account_id
     WHERE ${SPEND_WHERE} AND t.category IN (${LIVING_CATS.map(() => '?').join(',')})
       AND ${COUNT_DATE} >= ? AND ${COUNT_DATE} <= ? GROUP BY ${COUNT_DATE}`,
    ...NON_SPEND, ...LIVING_CATS, `${month}-01`, `${month}-31`);
  const days = new Array(daysInMonth(month)).fill(0);
  for (const r of rows) days[Number(r.date.slice(8)) - 1] = r.spent;
  for (const adjustment of await householdBudgetAdjustments(env, `${month}-01`, `${month}-31`)) {
    if (LIVING_CATS.includes(adjustment.category)) days[Number(adjustment.date.slice(8)) - 1] += adjustment.amountCents / 100;
  }
  let run = 0;
  return days.map((d) => Math.round((run += d) * 100) / 100);
}

export async function netWorth(db) {
  const accts = await all(db, "SELECT type, current FROM accounts WHERE hidden=0 AND subtype IS NOT 'partner'"); // not what your partner paid
  let assets = 0;
  let liabilities = 0;
  for (const a of accts) {
    const v = a.current || 0;
    if (a.type === 'credit' || a.type === 'loan') liabilities += v; // Plaid: negative = a credit the bank owes you
    else assets += v;
  }
  return { assets: round(assets), liabilities: round(liabilities), total: round(assets - liabilities) };
}

const round = (n) => Math.round(n * 100) / 100;

export async function overview(env, month) {
  const db = env.DB;
  const today = localDate(env);
  const thisMonth = monthOf(today);
  month = month || thisMonth;
  const prev = addMonths(month, -1);
  const isCurrent = month === thisMonth;
  const dayNum = isCurrent ? Number(today.slice(8)) : daysInMonth(month);

  const [byCat, budgets, prevToDate, cumulative, prevCumulative, merchants, nw, items, partner] = await Promise.all([
    spendByCategory(db, `${month}-01`, `${month}-31`, env),
    budgetsFor(db, month),
    spendByCategory(db, `${prev}-01`, `${prev}-${String(Math.min(dayNum, daysInMonth(prev))).padStart(2, '0')}`, env),
    dailyLiving(env, month),
    dailyLiving(env, prev),
    all(db, `SELECT t.merchant, ROUND(SUM(t.amount), 2) AS spent, COUNT(*) AS n, MAX(${LOGO_SQL}) AS logo, MAX(p.tile_color) AS tile_color, MAX(p.icon_url) AS icon, MAX(t.category) AS category
             FROM transactions t JOIN accounts a ON a.account_id=t.account_id ${PREFS_JOIN}
             WHERE ${SPEND_WHERE} AND ${COUNT_DATE} >= ? AND ${COUNT_DATE} <= ?
             GROUP BY t.merchant ORDER BY spent DESC LIMIT 5`, ...NON_SPEND, `${month}-01`, `${month}-31`),
    netWorth(db),
    all(db, 'SELECT item_id, institution, kind, status, last_error, last_sync FROM items'),
    partnerOf(db),
  ]);

  // Money in: this month's deposits by source, last month's total, and the 3-month average
  const INCOME_WHERE = `a.hidden=0 AND a.type IN ('credit','depository') AND t.category='Income' AND ${NOT_SPLIT} AND ${NOT_EXCLUDED}`;
  // dated by COUNT_DATE like spending, so a paycheck moved to another month counts there; the t.date
  // window (a payment is never moved more than 2 months) keeps the date index in use
  const IN_DATES = `${COUNT_DATE} >= ? AND ${COUNT_DATE} <= ? AND t.date >= ? AND t.date <= ?`;
  const inDates = (from, to) => [`${from}-01`, `${to}-31`, `${addMonths(from, -3)}-01`, `${addMonths(to, 3)}-31`];
  const sourcesIn = (m) => all(db, `SELECT t.merchant, ROUND(-SUM(t.amount), 2) AS amount, COUNT(*) AS n, MAX(t.date) AS lastDate,
               MAX(${LOGO_SQL}) AS logo, MAX(p.tile_color) AS tile_color, MAX(p.icon_url) AS icon, 'Income' AS category
             FROM transactions t JOIN accounts a ON a.account_id=t.account_id ${PREFS_JOIN}
             WHERE ${INCOME_WHERE} AND ${IN_DATES}
             GROUP BY t.merchant ORDER BY amount DESC`, ...inDates(m, m));
  const [incomeSources, prevIncomeSources, prevIncome, avgIncome, incomeMonths] = await Promise.all([
    sourcesIn(month),
    sourcesIn(prev),
    first(db, `SELECT ROUND(-SUM(t.amount), 2) AS v FROM transactions t JOIN accounts a ON a.account_id=t.account_id
               WHERE ${INCOME_WHERE} AND ${IN_DATES}`, ...inDates(prev, prev)),
    first(db, `SELECT -SUM(t.amount) AS v FROM transactions t JOIN accounts a ON a.account_id=t.account_id
               WHERE ${INCOME_WHERE} AND ${IN_DATES}`, ...inDates(addMonths(month, -3), prev)),
    monthsWithData(db, addMonths(month, -3), prev),
  ]);

  const { limits, since } = budgets;
  const categories = byCat.map((c) => ({ ...c }));
  const spent = round(byCat.reduce((s, c) => s + c.spent, 0));
  const averages = await categoryAverages(env, month);
  const { groups, buckets, totalBudget } = budgetModel(byCat, limits, averages);
  // who owes whom with your partner (src/shared.js), when you track it: positive = she owes you
  const shared = partner ? { name: partner.name, balance: await sharedBalance(db, partner) } : null;
  return {
    month, today, isCurrent, dayNum, daysInMonth: daysInMonth(month), budgetSince: since, plannedIncome: limits.income || null,
    spent, totalBudget, groups, buckets, income: round(incomeSources.reduce((s, r) => s + r.amount, 0)),
    prevSpentToDate: round(prevToDate.reduce((s, c) => s + c.spent, 0)),
    // the trend chart is Living only, so its comparison is too
    prevLivingToDate: round(prevToDate.filter((c) => LIVING_CATS.includes(c.category)).reduce((s, c) => s + c.spent, 0)),
    categories, cumulative: isCurrent ? cumulative.slice(0, dayNum) : cumulative, prevCumulative,
    incomeSources, prevIncome: prevIncome?.v || 0, avgIncome: round((avgIncome?.v || 0) / incomeMonths),
    // last month's payers not seen yet this month: expected around the same day
    expectedIncome: isCurrent ? prevIncomeSources
      .filter((r) => r.amount > 0 && !incomeSources.some((c) => c.merchant === r.merchant))
      .map((r) => ({ ...r, expectedDate: `${month}-${String(Math.min(Number(r.lastDate.slice(8)), daysInMonth(month))).padStart(2, '0')}` }))
      .sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : 1)) : [],
    topMerchants: merchants, netWorth: nw, items, shared,
    lastSync: items.map((i) => i.last_sync).filter(Boolean).sort().pop() || null,
  };
}

/**
 * The whole budget picture for a month.
 * limits: { 'bucket:Bills': 1800, 'bucket:Living': 2000 }; averages: 3-month average per category.
 * Category limits are automatic shares of their bucket (see allocate in categories.js).
 */
export function budgetModel(byCat, limits = {}, averages = {}) {
  const spentBy = Object.fromEntries(byCat.map((c) => [c.category, c.spent]));
  const catLimits = allocate(limits, averages);
  // Highest spending first, everywhere: groups within a budget and categories within a group
  // (ties go to the bigger limit)
  const bySpent = (a, b) => b.spent - a.spent || (b.limit || 0) - (a.limit || 0);
  const groups = GROUPS.map((g) => {
    const cats = g.cats
      .map((c) => ({ category: c, spent: round(spentBy[c] || 0), limit: catLimits[c] != null ? round(catLimits[c]) : null, own: limits[`cat:${c}`] > 0, average: averages[c] || 0 }))
      .sort(bySpent);
    const hasLimit = limits[`bucket:${g.bucket}`] > 0;
    return {
      key: g.key, bucket: g.bucket, color: g.color, members: g.cats, cats, overview: g.overview !== false,
      spent: round(cats.reduce((s, c) => s + c.spent, 0)),
      limit: hasLimit ? round(cats.reduce((s, c) => s + (c.limit || 0), 0)) : null,
      average: round(cats.reduce((s, c) => s + c.average, 0)),
    };
  }).sort((a, b) => (a.key === 'Everything else') - (b.key === 'Everything else') || bySpent(a, b)); // the catch-all group always last
  const buckets = BUCKETS.map((b) => {
    const gs = groups.filter((g) => g.bucket === b.key);
    return {
      key: b.key, color: b.color, pace: b.pace, limit: limits[`bucket:${b.key}`] || null,
      spent: round(gs.reduce((s, g) => s + g.spent, 0)), average: round(gs.reduce((s, g) => s + g.average, 0)),
      groups: gs.map((g) => g.key),
    };
  });
  const totalBudget = round(buckets.reduce((s, b) => s + (b.limit || 0), 0));
  return { groups, buckets, totalBudget };
}

// Total spending per month, for the month picker on the Overview
export async function monthlyTotals(env) {
  const rows = await all(env.DB,
    `SELECT substr(${COUNT_DATE}, 1, 7) AS month, ROUND(SUM(t.amount), 2) AS spent
     FROM transactions t JOIN accounts a ON a.account_id=t.account_id
     WHERE ${SPEND_WHERE} GROUP BY month ORDER BY month`, ...NON_SPEND);
  const byMonth = new Map(rows.map(row => [row.month, row]));
  for (const adjustment of await householdBudgetAdjustments(env, '0000-01-01', '9999-12-31')) {
    const month = adjustment.date.slice(0, 7);
    const row = byMonth.get(month) || { month, spent: 0 };
    row.spent = round(row.spent + adjustment.amountCents / 100);
    byMonth.set(month, row);
  }
  return { months: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)), thisMonth: monthOf(localDate(env)) };
}

// Average monthly spend per category over the last 3 full months, to help set budgets.
export async function categoryAverages(env, month) {
  // the 3 full months before the month being looked at (this month by default)
  const thisMonth = month || monthOf(localDate(env));
  const from = `${addMonths(thisMonth, -3)}-01`;
  const to = `${addMonths(thisMonth, -1)}-31`;
  const [rows, n] = await Promise.all([spendByCategory(env.DB, from, to, env), monthsWithData(env.DB, addMonths(thisMonth, -3), addMonths(thisMonth, -1), env)]);
  return Object.fromEntries(rows.map((r) => [r.category, round(r.spent / n)]));
}

// How many months from..to (YYYY-MM) come after the first transaction, at least 1, so an average
// over a window that starts before there was any history isn't spread over the empty months
async function monthsWithData(db, from, to, env = null) {
  const r = await first(db, 'SELECT MIN(date) AS d FROM transactions');
  const shared = env ? await householdBudgetAdjustments(env, `${from}-01`, `${to}-31`) : [];
  const dates = [r?.d, ...shared.map(entry => entry.date)].filter(Boolean).sort();
  const start = dates.length ? monthOf(dates[0]) : to;
  let n = 0;
  for (let m = from; m <= to; m = addMonths(m, 1)) if (m >= start) n++;
  return Math.max(1, n);
}

/** Finds charges that repeat on a regular schedule (subscriptions, bills). */
// Plaid's stream frequency -> how the app says it, and that cadence's charges per month
const PLAID_CADENCE = { WEEKLY: 'weekly', BIWEEKLY: 'every 2 weeks', SEMI_MONTHLY: 'twice a month', MONTHLY: 'monthly', ANNUALLY: 'yearly' };
const PER_MONTH = { weekly: 52 / 12, 'every 2 weeks': 26 / 12, 'twice a month': 2, monthly: 1, yearly: 1 / 12 };

export async function recurring(env) {
  const db = env.DB;
  const since = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const rows = await all(db,
    `SELECT t.merchant, t.date, t.amount, t.category, ${LOGO_SQL} AS logo, p.tile_color AS tile_color, p.icon_url AS icon,
            a.name AS account, a.mask, a.type AS account_type, a.color AS account_color FROM transactions t JOIN accounts a ON a.account_id=t.account_id ${PREFS_JOIN}
     WHERE a.type IN ('credit','depository') AND a.hidden=0 AND t.amount > 0 AND t.pending=0 AND ${NOT_SPLIT}
       AND t.category NOT IN (${NON_SPEND_SQL}) AND t.date >= ? ORDER BY t.date`, since);

  // merchants you marked "Not recurring"
  const hiddenRows = await all(db, 'SELECT merchant FROM recurring_hidden ORDER BY merchant COLLATE NOCASE');
  const hidden = new Set(hiddenRows.map((h) => h.merchant.toLowerCase().trim()));
  const pinnedRows = await all(db, 'SELECT merchant FROM recurring_pinned');
  const pinned = new Set(pinnedRows.map((h) => h.merchant.toLowerCase().trim()));

  const out = [];
  // 1) Plaid's own recurring streams come first: it sees far more history than we do, so it rarely
  //    mistakes habits for subscriptions. Names, categories and logos come from our copy of its latest charge.
  const streams = await all(db,
    `SELECT s.*, t.merchant AS txn_merchant, t.category, ${LOGO_SQL} AS logo, p.tile_color AS tile_color, p.icon_url AS icon,
            a.name AS account, a.mask, a.type AS account_type, a.color AS account_color
     FROM plaid_streams s JOIN accounts a ON a.account_id = s.account_id
     LEFT JOIN transactions t ON t.id = s.txn_id ${PREFS_JOIN}
     WHERE s.is_active = 1 AND COALESCE(s.status, '') != 'TOMBSTONED' AND a.hidden = 0`);
  const covered = new Set();
  for (const s of streams) {
    const cadence = PLAID_CADENCE[s.frequency];
    const merchant = s.txn_merchant || s.merchant;
    const key = (merchant || '').toLowerCase().trim();
    // Plaid also takes a regular gyro run for a subscription: meals and shopping never count
    if (!cadence || !key || hidden.has(key) || covered.has(key) || NON_SPEND.includes(s.category) || EVERYDAY.has(s.category)) continue;
    const last = s.last_amount ?? s.avg_amount;
    if (!(last > 0)) continue;
    const variable = s.avg_amount != null && Math.abs(s.avg_amount - last) > Math.max(0.5, last * 0.05);
    const amount = round(variable ? s.avg_amount : last);
    covered.add(key);
    out.push({
      merchant, category: s.category || 'Other', logo: s.logo, tile_color: s.tile_color, icon: s.icon,
      account: s.account, mask: s.mask, account_type: s.account_type, account_color: s.account_color,
      cadence, amount, variable, monthly: round(amount * PER_MONTH[cadence]), lastDate: s.last_date,
      nextDate: s.next_date || nextChargeDate(s.last_date, cadence, cadence === 'every 2 weeks' ? 14 : 15), count: null, source: 'plaid',
    });
  }

  // 2) Our own detection fills the gaps: banks Plaid has no list for, and charges it didn't catch
  const groups = {};
  for (const r of rows) {
    const key = (r.merchant || '').toLowerCase().trim();
    if (!key || hidden.has(key) || covered.has(key)) continue;
    (groups[key] ||= []).push(r);
  }

  for (const [key, list] of Object.entries(groups)) {
    // Marked recurring by hand: monthly, the amount the median of its last three bills (same-day payments add up)
    if (pinned.has(key)) {
      const days = [];
      for (const r of list) {
        const d = days[days.length - 1];
        if (d && d.date === r.date) d.amount = round(d.amount + r.amount); else days.push({ ...r });
      }
      const last = days[days.length - 1];
      const amount = round(median(days.slice(-3).map((c) => c.amount)));
      out.push({
        merchant: last.merchant, category: last.category, logo: list.find((r) => r.logo)?.logo || null, tile_color: list.find((r) => r.tile_color)?.tile_color || null, icon: list.find((r) => r.icon)?.icon || null,
        account: last.account, mask: last.mask, account_type: last.account_type, account_color: last.account_color,
        cadence: 'monthly', amount, variable: days.length > 1 && days.some((c) => Math.abs(c.amount - amount) >= 0.01), monthly: amount, lastDate: last.date,
        nextDate: nextChargeDate(last.date, 'monthly'), count: days.length, pinned: true,
      });
      continue;
    }
    // 1) Same merchant, similar amount (e.g. two different Apple subscriptions are two clusters)
    const found = [];
    for (const cluster of amountClusters(list)) {
      const hit = detectCadence(cluster);
      if (hit) found.push({ ...hit, variable: false });
    }
    // 2) Bills whose amount varies (utilities): about one charge per month, regular timing
    if (!found.length) {
      const hit = detectCadence(list, { onlyMonthly: true });
      if (hit) found.push({ ...hit, variable: true });
    }
    for (const f of found) {
      const last = f.charges[f.charges.length - 1];
      const amount = f.variable ? round(median(f.charges.slice(-3).map((c) => c.amount))) : last.amount;
      const monthly = f.cadence === 'monthly' ? amount : f.cadence === 'weekly' ? amount * 52 / 12 : amount / 12;
      out.push({
        merchant: last.merchant, category: last.category, logo: list.find((r) => r.logo)?.logo || null, tile_color: list.find((r) => r.tile_color)?.tile_color || null, icon: list.find((r) => r.icon)?.icon || null,
        // the card or account it was last charged to
        account: last.account, mask: last.mask, account_type: last.account_type, account_color: last.account_color,
        cadence: f.cadence, amount, variable: f.variable, monthly: round(monthly), lastDate: last.date,
        nextDate: nextChargeDate(last.date, f.cadence, f.gap), count: f.charges.length,
      });
    }
  }
  out.sort((a, b) => b.monthly - a.monthly);
  return { items: out, monthlyTotal: round(out.reduce((s, r) => s + r.monthly, 0)), hidden: hiddenRows.map((h) => h.merchant) };
}

// Monthly and yearly charges land on the same day of the month (clamped for short months);
// weekly ones every 7 days. No usable last date: no next date (null)
function nextChargeDate(lastDate, cadence, gap) {
  const d = new Date(`${lastDate}T00:00:00Z`);
  if (!lastDate || Number.isNaN(d.getTime())) return null;
  if (cadence === 'weekly') return new Date(d.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  if (cadence !== 'monthly' && cadence !== 'yearly') return new Date(d.getTime() + gap * 864e5).toISOString().slice(0, 10);
  const months = cadence === 'yearly' ? 12 : 1;
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d.getUTCDate(), dim))).toISOString().slice(0, 10);
}

function amountClusters(list) {
  const sorted = [...list].sort((a, b) => a.amount - b.amount);
  const clusters = [];
  for (const r of sorted) {
    const c = clusters[clusters.length - 1];
    if (c && Math.abs(r.amount - c[0].amount) <= Math.max(1, c[0].amount * 0.15)) c.push(r);
    else clusters.push([r]);
  }
  return clusters.filter((c) => c.length >= 2).map((c) => c.sort((a, b) => (a.date < b.date ? -1 : 1)));
}

// Everyday spending that repeats by habit, not by subscription
const EVERYDAY = new Set(['Dining', 'Groceries', 'Shopping']);

function detectCadence(charges, { onlyMonthly = false } = {}) {
  const byDay = [];
  for (const r of charges) if (!byDay.length || byDay[byDay.length - 1].date !== r.date) byDay.push(r);
  if (byDay.length < 2) return null;
  const times = byDay.map((r) => Date.parse(r.date));
  const gaps = times.slice(1).map((t, i) => (t - times[i]) / 864e5);
  const gap = median(gaps);

  // A brand-new subscription: two identical charges about a month apart
  const identical = byDay.every((r) => Math.abs(r.amount - byDay[0].amount) < 0.01);
  const monthlyCount = identical && !onlyMonthly ? 2 : 3;

  let cadence = null;
  if (gap >= 26 && gap <= 35 && byDay.length >= monthlyCount) cadence = 'monthly';
  else if (!onlyMonthly && gap >= 6 && gap <= 8 && byDay.length >= 5) cadence = 'weekly';
  else if (!onlyMonthly && gap >= 350 && gap <= 380) cadence = 'yearly';
  if (!cadence) return null;

  // Only two charges (the brand-new-subscription case): a subscription bills on about the same day each
  // month, and two same-priced meals or grocery runs a month apart aren't one
  if (cadence === 'monthly' && byDay.length < 3) {
    if (EVERYDAY.has(byDay[byDay.length - 1].category)) return null;
    const diff = Math.abs(Number(byDay[0].date.slice(8)) - Number(byDay[1].date.slice(8)));
    if (Math.min(diff, 31 - diff) > 3) return null;
  }

  // Timing must be regular, not just a coincidental median
  const regular = gaps.filter((g) => Math.abs(g - gap) <= gap * 0.25).length / gaps.length;
  if (regular < 0.7) return null;
  // Variable bills: amounts may move, but not wildly, and meals or shopping trips aren't bills
  if (onlyMonthly) {
    if (EVERYDAY.has(byDay[byDay.length - 1].category)) return null;
    const amts = byDay.map((r) => r.amount);
    const m = median(amts);
    if (amts.some((a) => a > m * 2.5 || a < m * 0.3)) return null;
  }
  // Drop ones that seem to have stopped (missed more than ~1.6 cycles)
  if ((Date.now() - times[times.length - 1]) / 864e5 > gap * 1.6) return null;
  return { cadence, gap, charges: byDay };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Money you put into (+) or took out of (-) an investment account by this transaction, else 0.
 * Brokerages label it differently: cash deposits/withdrawals (Fidelity), IRA contributions/distributions,
 * or transfers with no security attached (Robinhood). Shares moved in from (or out to) another brokerage
 * count at what they were worth that day: the transfer's amount, else quantity x its price, else quantity x
 * that day's close (prices, from transferPrices), since brokerages send these with amount and price 0.
 * A brokerage's IRA match (Robinhood sends it as a contribution named "...(IRA Match)...") is the brokerage's
 * money, not yours, so it counts as gain.
 */
const MONEY_SUBTYPES = ['deposit', 'withdrawal', 'contribution', 'distribution'];
function moneyIn(t, prices) {
  if (t.type === 'transfer' && t.security_id) {
    const dir = Math.sign(t.quantity || -t.amount || 0); // shares in: +
    const price = t.price > 0 ? t.price : prices?.get(t) || 0;
    return dir * (t.amount ? Math.abs(t.amount) : Math.abs(t.quantity || 0) * price);
  }
  if (/\bIRA Match\b/i.test(t.name || '')) return 0;
  const money = (t.type === 'cash' && MONEY_SUBTYPES.includes(t.subtype)) || (t.type === 'transfer' && !t.security_id);
  return money ? -(t.amount || 0) : 0; // Plaid: money into the account is negative
}

// The close on the day (or the last one in the week before) for each share transfer sent with no amount or price,
// from the stored daily prices, keyed by the transaction; cash-fund shares are $1. Unknown ones are left out (count 0).
async function transferPrices(db, txs, sec) {
  const prices = new Map();
  await Promise.all(txs.filter((t) => t.type === 'transfer' && t.security_id && !t.amount && !(t.price > 0)).map(async (t) => {
    const s = sec[t.security_id] || {};
    if (s.is_cash) { prices.set(t, 1); return; }
    if (!s.ticker) return;
    const r = await first(db, 'SELECT close FROM prices WHERE ticker=? AND date <= ? AND date >= ? ORDER BY date DESC LIMIT 1',
      s.ticker, t.date, addDays(t.date, -7));
    if (r?.close > 0) prices.set(t, r.close);
  }));
  return prices;
}

/**
 * Investments: value, what you put in, positions, monthly contributions, dividends and recent activity.
 * Positions come from the brokerage's holdings when it sends them; otherwise (Fidelity) they're
 * rebuilt from the buy/sell history and priced at the latest close.
 */
export async function investments(env) {
  const db = env.DB;
  const [accts, holdings, txs, secs] = await Promise.all([
    all(db, `SELECT a.account_id, a.name, a.mask, a.subtype, a.current, a.hidden, i.institution
             FROM accounts a JOIN items i ON i.item_id=a.item_id WHERE a.type='investment' ORDER BY i.institution, a.name`),
    all(db, 'SELECT account_id, security_id, symbol, name, quantity, value FROM holdings'),
    all(db, 'SELECT account_id, security_id, date, name, type, subtype, amount, quantity, price FROM inv_transactions ORDER BY date, id'),
    all(db, 'SELECT security_id, ticker, name, type, close_price, close_price_as_of, is_cash FROM securities'),
  ]);
  const sec = Object.fromEntries(secs.map((s) => [s.security_id, s]));
  const visible = new Set(accts.filter((a) => !a.hidden).map((a) => a.account_id));
  const mine = txs.filter((t) => visible.has(t.account_id));

  // Positions: each account's own holdings list when the brokerage sends one; otherwise (Fidelity) rebuilt
  // from its buy/sell history (quantity: + bought, - sold), average cost from the buys
  const listed = holdings.filter((h) => visible.has(h.account_id));
  const hasList = new Set(listed.map((h) => h.account_id));
  const pos = {};
  for (const t of mine) {
    if (hasList.has(t.account_id)) continue;
    if (!t.security_id || (t.type !== 'buy' && t.type !== 'sell' && t.type !== 'transfer')) continue;
    const p = (pos[`${t.account_id}|${t.security_id}`] ||= { id: t.security_id, account_id: t.account_id, qty: 0, boughtQty: 0, boughtAmt: 0 });
    p.qty += t.quantity || 0;
    if (t.type === 'buy' && t.quantity > 0) { p.boughtQty += t.quantity; p.boughtAmt += t.amount; }
  }
  const rebuilt = Object.values(pos).filter((p) => Math.abs(p.qty) > 1e-6).map((p) => {
    const s = sec[p.id] || {};
    const cash = Boolean(s.is_cash);
    const price = cash ? 1 : s.close_price || 0;
    const value = round(p.qty * price);
    const cost = cash ? value : p.boughtQty ? round((p.boughtAmt / p.boughtQty) * p.qty) : null;
    return { account_id: p.account_id, ticker: s.ticker || null, name: s.name || 'Unknown', cash, quantity: p.qty,
      priceAsOf: s.close_price_as_of || null, value, cost };
  });
  const fromLists = listed.map((h) => ({ account_id: h.account_id, ticker: h.symbol || sec[h.security_id]?.ticker || null,
    name: h.name || sec[h.security_id]?.name || 'Unknown', cash: Boolean(sec[h.security_id]?.is_cash), quantity: h.quantity || 0,
    priceAsOf: null, value: h.value || 0, cost: null }));
  // One line per ticker, however many accounts hold it
  const merged = {};
  for (const p of [...fromLists, ...rebuilt]) {
    const m = (merged[p.cash ? 'cash' : p.ticker || p.name] ||= { ticker: p.ticker, name: p.name, cash: p.cash, quantity: 0, value: 0, cost: 0, priceAsOf: p.priceAsOf, accounts: new Set() });
    m.quantity += p.quantity; m.value += p.value; m.accounts.add(p.account_id);
    m.cost = m.cost == null || p.cost == null ? null : m.cost + p.cost;
  }
  const positions = Object.values(merged).map((m) => ({
    ticker: m.ticker, name: m.name, cash: m.cash, quantity: Math.round(m.quantity * 10000) / 10000,
    price: m.cash ? 1 : m.quantity ? round(m.value / m.quantity) : 0, priceAsOf: m.priceAsOf, value: round(m.value),
    cost: m.cost == null ? null : round(m.cost), gain: m.cost == null || m.cash ? null : round(m.value - m.cost), accounts: m.accounts.size,
  })).sort((a, b) => b.value - a.value);

  const monthOfDate = (d) => d.slice(0, 7);
  const acctName = Object.fromEntries(accts.map((a) => [a.account_id, a.name]));
  const byMonth = {};
  let deposited = 0; let withdrawn = 0; let dividends = 0;
  const prices = await transferPrices(db, mine, sec);
  for (const t of mine) {
    const m = (byMonth[monthOfDate(t.date)] ||= { month: monthOfDate(t.date), deposits: 0, withdrawals: 0, dividends: 0, items: [] });
    const moved = moneyIn(t, prices);
    // what makes up the month's bar, so tapping it can list them
    const item = (kind, amount) => m.items.push({ date: t.date, name: t.name, kind, amount: round(amount), account: acctName[t.account_id] || '' });
    if (moved > 0) { m.deposits += moved; deposited += moved; item('deposit', moved); }
    else if (moved < 0) { m.withdrawals -= moved; withdrawn -= moved; item('withdrawal', moved); }
    else if (t.subtype === 'dividend' || t.subtype === 'interest' || t.subtype === 'qualified dividend' || t.subtype === 'non-qualified dividend') { m.dividends -= t.amount; dividends -= t.amount; item('dividend', -t.amount); }
  }
  const months = Object.values(byMonth).sort((a, b) => (a.month < b.month ? -1 : 1))
    .map((m) => ({ ...m, deposits: round(m.deposits), withdrawals: round(m.withdrawals), dividends: round(m.dividends) }));

  // what's typical each month (the median of months with a deposit)
  const deps = months.map((m) => m.deposits).filter((v) => v > 0).sort((a, b) => a - b);
  const typicalDeposit = deps.length ? deps[Math.floor(deps.length / 2)] : 0;

  const value = round(accts.filter((a) => !a.hidden).reduce((s, a) => s + (a.current || 0), 0));
  const contributed = round(deposited - withdrawn);
  // recent activity, leaving out the automatic moves into and out of the cash fund
  const activity = mine.filter((t) => !((t.type === 'buy' || t.type === 'sell') && sec[t.security_id]?.is_cash))
    .slice(-40).reverse().map((t) => ({
      date: t.date, type: t.type, subtype: t.subtype, name: t.name, ticker: sec[t.security_id]?.ticker || null,
      amount: t.amount, quantity: t.quantity, price: t.price,
    }));
  return {
    accounts: accts, value, contributed, gain: round(value - contributed), dividends: round(dividends),
    since: mine[0]?.date || null, typicalDeposit, positions, months, activity,
  };
}

/**
 * Daily closing prices for a ticker since a date, cached in the prices table and refreshed once a day.
 * Only the ticker symbol leaves the app. Returns {} if the price service can't be reached.
 */
async function dailyCloses(env, ticker, fromDate) {
  const db = env.DB;
  const today = localDate(env);
  const have = await first(db, 'SELECT MIN(date) AS lo, MAX(date) AS hi FROM prices WHERE ticker=?', ticker);
  const fresh = have?.hi && have.lo <= fromDate && (Date.now() - Date.parse(`${have.hi}T21:00:00Z`)) < 36 * 3600e3;
  const stamp = await first(db, "SELECT value FROM settings WHERE key=?", `prices:${ticker}`);
  if (!fresh && stamp?.value !== today) {
    try {
      const p1 = Math.floor(Date.parse(`${fromDate}T00:00:00Z`) / 1000) - 7 * 86400;
      const p2 = Math.floor(Date.now() / 1000) + 86400;
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${p1}&period2=${p2}&interval=1d`,
        { headers: { 'User-Agent': 'Mozilla/5.0' }, cf: { cacheTtl: 3600 } });
      const j = await r.json();
      const res = j?.chart?.result?.[0];
      const ts = res?.timestamp || [];
      const closes = res?.indicators?.quote?.[0]?.close || [];
      const tz = res?.meta?.exchangeTimezoneName || 'America/New_York';
      const stmts = [];
      ts.forEach((t, i) => {
        if (closes[i] == null) return;
        const date = new Date(t * 1000).toLocaleDateString('en-CA', { timeZone: tz });
        stmts.push(db.prepare('INSERT OR REPLACE INTO prices (ticker, date, close) VALUES (?, ?, ?)').bind(ticker, date, closes[i]));
      });
      stmts.push(db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(`prices:${ticker}`, today));
      for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    } catch (e) { console.log('price fetch failed', ticker, e.message); }
  }
  const rows = await all(db, 'SELECT date, close FROM prices WHERE ticker=? AND date >= ? ORDER BY date', ticker, addDays(fromDate, -7));
  return Object.fromEntries(rows.map((r) => [r.date, r.close]));
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * What the investment accounts were worth each day, next to what had been put in by then.
 * Shares come from the buy/sell history; prices from daily closes (or the trade prices when
 * closes aren't available).
 */
export async function investmentHistory(env) {
  const db = env.DB;
  const [accts, txs, secs] = await Promise.all([
    all(db, "SELECT account_id FROM accounts WHERE type='investment' AND hidden=0"),
    all(db, 'SELECT account_id, security_id, date, type, subtype, amount, quantity, price FROM inv_transactions ORDER BY date, id'),
    all(db, 'SELECT security_id, ticker, is_cash, close_price, close_price_as_of FROM securities'),
  ]);
  const visible = new Set(accts.map((a) => a.account_id));
  const mine = txs.filter((t) => visible.has(t.account_id));
  if (!mine.length) return { points: [] };
  const sec = Object.fromEntries(secs.map((s) => [s.security_id, s]));
  const start = mine[0].date;
  const today = localDate(env);

  // prices per security: daily closes, plus each trade's own price and the latest close as fallbacks
  const priceBook = {};
  for (const id of new Set(mine.map((t) => t.security_id).filter(Boolean))) {
    const s = sec[id] || {};
    if (s.is_cash) continue;
    const book = s.ticker ? await dailyCloses(env, s.ticker, start) : {};
    for (const t of mine) if (t.security_id === id && t.price > 0 && !(t.date in book)) book[t.date] = t.price;
    if (s.close_price && s.close_price_as_of && !(s.close_price_as_of in book)) book[s.close_price_as_of] = s.close_price;
    priceBook[id] = book;
  }

  // what shares transferred in were worth, from the closes just stored (the same values investments() uses)
  const prices = await transferPrices(db, mine, sec);

  // Value = settled cash + the money market fund + shares at that day's price.
  // Every transaction moves cash by its amount (Plaid: positive = cash out), so a purchase leaves cash
  // the day it happens even when the money market sale that pays for it settles days later.
  const shares = {}; const last = {};
  let invested = 0; let cash = 0; let fund = 0;
  const byDate = {};
  for (const t of mine) (byDate[t.date] ||= []).push(t);
  const points = [];
  for (let d = start; d <= today; d = addDays(d, 1)) {
    for (const t of byDate[d] || []) {
      invested += moneyIn(t, prices);
      cash -= t.amount || 0;
      if (t.security_id && (t.type === 'buy' || t.type === 'sell' || t.type === 'transfer')) {
        if (sec[t.security_id]?.is_cash) fund += t.quantity || 0;
        else shares[t.security_id] = (shares[t.security_id] || 0) + (t.quantity || 0);
      }
    }
    let value = cash + fund;
    for (const [id, q] of Object.entries(shares)) {
      const p = priceBook[id]?.[d];
      if (p != null) last[id] = p;
      value += q * (last[id] || 0);
    }
    points.push({ date: d, value: round(value), invested: round(invested) });
  }
  return { points };
}
