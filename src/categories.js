export const CATEGORIES = [
  'Dining', 'Groceries', 'Shopping', 'Transport', 'Car', 'Travel', 'Entertainment', 'Subscriptions',
  'Bills & Utilities', 'Housing', 'Health', 'Personal Care', 'Education', 'Services', 'Home',
  'Gifts & Charity', 'Loans', 'Fees', 'Other', 'Zelle & Venmo', 'Income', 'Transfer', 'Shared',
];
// Money sent to and received from people; counted in Living (see transferCategory)
export const P2P = 'Zelle & Venmo';

// Money between you and your partner (src/shared.js): her share of a charge you paid, your share of one she
// paid (as money you owe her) and the Zelles that settle up. Never spending; its rows add up to who owes whom.
export const SHARED = 'Shared';

// Not counted as spending
export const NON_SPEND = ['Income', 'Transfer', SHARED];
// ...as a SQL list, for queries that leave them out: t.category NOT IN (${NON_SPEND_SQL})
export const NON_SPEND_SQL = NON_SPEND.map((c) => `'${c}'`).join(', ');

// You set two budgets: Bills and Living. Every group and category inside gets an automatic
// share of its budget, in proportion to what you usually spend there (3-month average).
// Shown in this order everywhere: Living first, then Bills
export const BUCKETS = [
  { key: 'Living', color: '#7c9cff', pace: true },
  { key: 'Bills', color: '#c9a24a', pace: false },  // paid on fixed dates
];
export const GROUPS = [
  { key: 'Bills & housing', bucket: 'Bills', color: '#c9a24a', cats: ['Housing', 'Bills & Utilities', 'Subscriptions', 'Loans'] },
  { key: 'Food', bucket: 'Living', color: '#d38a3a', cats: ['Dining', 'Groceries'] },
  { key: 'Shopping', bucket: 'Living', color: '#c0628f', cats: ['Shopping', 'Home'] },
  { key: 'Getting around', bucket: 'Living', color: '#4f8fbf', cats: ['Transport', 'Travel'] },
  { key: 'Car', bucket: 'Living', color: '#d06a3c', cats: ['Car'] }, // gas, parking, tolls, service (insurance is a bill)
  { key: 'Fun', bucket: 'Living', color: '#8c74c9', cats: ['Entertainment'] },
  { key: 'People', bucket: 'Living', color: '#4f9e8f', cats: ['Zelle & Venmo'], overview: false }, // still counts in Living; not shown on the Overview or Budgets, no budget share
  { key: 'Everything else', bucket: 'Living', color: '#8d8d8d', cats: ['Health', 'Personal Care', 'Education', 'Services', 'Gifts & Charity', 'Fees', 'Other'] },
];
export const BUDGET_KEYS = BUCKETS.map((b) => `bucket:${b.key}`);
// A category's own limit (in place of its automatic share); 0 puts it back to automatic
export const CATEGORY_LIMIT_KEYS = GROUPS.filter((g) => g.overview !== false).flatMap((g) => g.cats.map((c) => `cat:${c}`));

/**
 * Split each bucket's budget across its categories by average spend.
 * limits: { 'bucket:Living': 2000, 'cat:Dining': 300 }, averages: { Dining: 400, ... } -> { Dining: 812.5, ... }
 */
export function allocate(limits, averages) {
  const out = {};
  for (const b of BUCKETS) {
    const L = limits[`bucket:${b.key}`];
    if (!L) continue;
    // a group kept off the Overview and Budgets (People) gets no share; its spending still counts in the bucket
    const cats = GROUPS.filter((g) => g.bucket === b.key && g.overview !== false).flatMap((g) => g.cats);
    // a category with its own limit ('cat:Dining') keeps it; the rest share what's left of the bucket
    const own = cats.filter((c) => limits[`cat:${c}`] > 0);
    for (const c of own) out[c] = limits[`cat:${c}`];
    const rest = cats.filter((c) => !own.includes(c));
    const left = Math.max(0, L - own.reduce((s, c) => s + out[c], 0));
    const sum = rest.reduce((s, c) => s + Math.max(averages[c] || 0, 0), 0);
    for (const c of rest) out[c] = sum ? (left * Math.max(averages[c] || 0, 0)) / sum : left / rest.length;
  }
  return out;
}

const SUBSCRIPTION_RE = /netflix|spotify|hulu|disney|youtube|apple\.com\/bill|icloud|google \*(storage|one)|chatgpt|openai|anthropic|claude|adobe|prime video|amazon prime|max\.com|hbo|paramount|peacock|audible|patreon|github|notion|dropbox|microsoft 365|xbox|playstation|nintendo|crunchyroll/i;

// Driving your own car; rides, transit and scooters stay Transport
const CAR_TRANSPORT = ['TRANSPORTATION_GAS', 'TRANSPORTATION_PARKING', 'TRANSPORTATION_TOLLS'];

function fromPlaid(primary, detailed) {
  switch (primary) {
    case 'FOOD_AND_DRINK': return detailed === 'FOOD_AND_DRINK_GROCERIES' ? 'Groceries' : 'Dining';
    case 'GENERAL_MERCHANDISE': return 'Shopping';
    case 'TRANSPORTATION': return CAR_TRANSPORT.includes(detailed) ? 'Car' : 'Transport';
    case 'TRAVEL': return 'Travel';
    case 'ENTERTAINMENT': return 'Entertainment';
    case 'RENT_AND_UTILITIES': return detailed === 'RENT_AND_UTILITIES_RENT' ? 'Housing' : 'Bills & Utilities';
    case 'MEDICAL': return 'Health';
    case 'PERSONAL_CARE': return 'Personal Care';
    case 'GENERAL_SERVICES':
      return detailed === 'GENERAL_SERVICES_EDUCATION' ? 'Education'
        : detailed === 'GENERAL_SERVICES_AUTOMOTIVE' ? 'Car'
        : detailed === 'GENERAL_SERVICES_INSURANCE' ? 'Bills & Utilities' : 'Services'; // insurance, car's included, is a bill
    case 'HOME_IMPROVEMENT': return 'Home';
    case 'GOVERNMENT_AND_NON_PROFIT': return 'Gifts & Charity';
    case 'LOAN_PAYMENTS': return detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' ? 'Transfer' : 'Loans';
    case 'TRANSFER_IN':
    case 'TRANSFER_OUT': return 'Transfer';
    case 'INCOME': return 'Income';
    case 'BANK_FEES': return 'Fees';
    default: return 'Other';
  }
}

const P2P_RE = /\bzelle\b|\bvenmo\b|cash app|square cash|paypal|apple cash/i;
// How Bank of America names some Zelle payments that come in: "JANE DOE ON 12/02"
const NAME_ON_DATE_RE = /^[a-z][a-z .'-]* on \d{2}\/\d{2}$/i;
const INVEST_RE = /fidelity|fid bkg|schwab|vanguard|robinhood|e\*?trade|webull|wealthfront|betterment|coinbase|merrill|acorns/i;

// The note on a Zelle payment, as each bank writes it:
//   Zelle payment from JANE DOE for "12.01.26 - 12.31.26 Rent"
//   ZELLE FROM JANE DOE ON 11/16 REF # WFCT22WQ6DT9 ELECTRICITY   (Wells Fargo, Bank of America, Chase)
const memoOf = (name = '') => (name.match(/ for "([^"]*)/) || name.match(/\bREF\s*#\s*\S+\s+(.+)$/i) || [])[1] || '';
const RENT_RE = /\brent\b|\blease\b/i;
const BILL_RE = /utilit|electric|\bpower\b|\bwater\b|internet|wi-?fi|xfinity|comcast|spectrum|verizon|t-mobile|at&t|renter|insurance/i;

// A roommate paying back their share of rent or a bill offsets that bill, not Living
function billFromMemo(name) {
  const memo = memoOf(name);
  if (RENT_RE.test(memo)) return 'Housing';
  if (BILL_RE.test(memo)) return 'Bills & Utilities';
  return null;
}

/**
 * The month a payment is for, when its note names a whole calendar month that isn't the month
 * it arrived in: "12.01.26 - 12.31.26 Rent" paid in November counts in December. Returns the
 * first day of that month, or null. Partial periods (a bill's 10.05-11.03 cycle) stay put.
 */
export function countsInFromMemo(name, date) {
  const m = memoOf(name).match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\s*(?:-|–|~|to)\s*(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/i);
  if (!m) return null;
  const [mo1, d1, y1, mo2, d2, y2] = m.slice(1).map(Number);
  const year = y1 < 100 ? 2000 + y1 : y1;
  if (mo1 !== mo2 || y1 !== y2 || d1 !== 1 || mo1 < 1 || mo1 > 12) return null;
  if (d2 !== new Date(Date.UTC(year, mo1, 0)).getUTCDate()) return null;
  const month = `${year}-${String(mo1).padStart(2, '0')}`;
  const gap = (year - Number(date.slice(0, 4))) * 12 + mo1 - Number(date.slice(5, 7));
  return gap !== 0 && Math.abs(gap) <= 2 ? `${month}-01` : null;
}

/**
 * Transfers that are really spending count in the Living budget: money with people (both ways,
 * so what friends pay you back offsets what you spent), cash withdrawals, wires out, and card
 * charges Plaid files as transfers. Still not spending: card payments, moves between your own
 * accounts, investing, and deposits or wires coming in.
 */
function transferCategory(detailed = '', text, name) {
  if (INVEST_RE.test(text)) return 'Transfer';
  if (detailed.endsWith('_FROM_APPS') || P2P_RE.test(text) || NAME_ON_DATE_RE.test(name.trim())) return billFromMemo(name) || P2P;
  if (['TRANSFER_OUT_WITHDRAWAL', 'TRANSFER_OUT_WIRE', 'TRANSFER_OUT_OTHER_TRANSFER_OUT'].includes(detailed)) return 'Other';
  return 'Transfer';
}

export function categorize(tx, rules) {
  const text = `${tx.merchant || ''} ${tx.name || ''}`.toLowerCase();
  // the most specific rule wins: "Amazon Prime" over "Amazon"
  let rule = null;
  for (const r of rules) if (text.includes(r.pattern.toLowerCase()) && (!rule || r.pattern.length > rule.pattern.length)) rule = r;
  if (rule) return rule.category;
  const pfc = tx.personal_finance_category || {};
  let cat = fromPlaid(pfc.primary, pfc.detailed);
  if (pfc.primary === 'TRANSFER_IN' || pfc.primary === 'TRANSFER_OUT') cat = transferCategory(pfc.detailed || '', text, tx.name || '');
  if (!['Transfer', 'Income', P2P].includes(cat) && SUBSCRIPTION_RE.test(text)) return 'Subscriptions';
  return cat;
}

/**
 * Money sent to or received from a person (Zelle, Venmo, ...), judged from the bank's description,
 * so a Zelle the memo rule filed under Housing still counts as one.
 */
export const isPeerPayment = (t) => P2P_RE.test(`${t.merchant || ''} ${t.name || ''}`) || NAME_ON_DATE_RE.test((t.name || '').trim());

/**
 * Who a Zelle payment was from or to, and its note, from the bank's description (public/app.js p2pOf
 * reads it the same way). null when the description doesn't name a person.
 */
export function p2pOf(t) {
  const name = (t.name || '').trim();
  let m = name.match(/^zelle (?:payment )?(from|to) (.+?) on \d{2}\/\d{2}(?:\s+ref\s*#\s*\S+)?\s*(.*)$/i);
  if (m) return { dir: m[1].toLowerCase(), who: m[2], memo: m[3].trim() };
  m = name.match(/^zelle (?:payment )?(from|to) (.+?)(?: for "([^"]*)")?$/i);
  if (m) return { dir: m[1].toLowerCase(), who: m[2], memo: (m[3] || '').trim() };
  m = name.match(/^([a-z][a-z .'-]*) on \d{2}\/\d{2}$/i);
  if (m) return { dir: t.amount < 0 ? 'from' : 'to', who: m[1], memo: '' };
  return null;
}
