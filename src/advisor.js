// "Which card?": ranks your cards for a purchase you describe, from their perks (web lookup, else src/cards.js)
import { all, first } from './db.js';
import { matchCard, cardJson } from './cards.js';
import { savedPerks } from './research.js';
import { CATEGORIES, NON_SPEND, NON_SPEND_SQL, GROUPS, P2P } from './categories.js';
import { categoryAverages } from './insights.js';

// Ranking goes through OpenAI's Decisions API: it picks among given options and returns probabilities,
// so the model only judges which of a card's earn rules applies; the values themselves are plain arithmetic.
const DECISIONS_MODEL = 'gpt-6-luna';
const SPEND_CATEGORIES = CATEGORIES.filter((c) => !NON_SPEND.includes(c));

/**
 * Cards you can pay with: visible credit cards, plus checking accounts (debit cards) as the no-rewards baseline.
 * Each card's perks come from its last web lookup (perks_from 'web'), else the hand-kept catalog ('saved').
 */
export async function yourCards(db) {
  const rows = await all(db, `SELECT account_id, name, official_name, mask, type, subtype, card_product FROM accounts
    WHERE hidden=0 AND (type='credit' OR subtype='checking') ORDER BY type, name`);
  const web = await savedPerks(db);
  return rows.map((a) => {
    const w = web[a.account_id];
    const saved = cardJson(matchCard(a));
    // A lookup that couldn't put a value on a point keeps the hand-kept estimate (or 1¢)
    const card = w?.data ? { ...w.data, pointCents: w.data.pointCents ?? saved?.pointCents ?? 1, updated: w.fetched_at.slice(0, 7) } : saved;
    return { ...a, card, perks_from: w?.data ? 'web' : saved ? 'saved' : null, checked_at: w?.fetched_at || null, lookup_error: w?.error || null };
  });
}

const isCash = (c) => /cash/i.test(c.unit || '');
const round = (n) => Math.round(n * 100) / 100;
/** "3% cash back" or "2x Delta miles (~2.2%)" */
function valueText(card, rate) {
  const pct = round(rate * (card.pointCents ?? 1));
  return isCash(card) ? `${rate}% cash back` : `${rate}x ${card.unit || 'points'} (~${pct}%)`;
}
// "3% on Dining" or "2x only when buying from Delta": a merchant bonus is spelled out as merchant-only
const ruleLabel = (card, e) => {
  const rate = `${e.rate}${isCash(card) ? '%' : 'x'}`;
  if (e.merchants.length) return `${rate} only when buying from ${e.merchants.join(' or ')}`;
  return `${rate} on ${e.categories.join(', ') || 'listed purchases'}`;
};

// Words in a purchase description that never name a merchant
const HINT_STOP_WORDS = new Set(['the', 'and', 'for', 'from', 'with', 'about', 'some', 'buying', 'buy', 'bought', 'paying', 'pay',
  'order', 'ordering', 'get', 'getting', 'new', 'online', 'store', 'dollars', 'usd', 'worth', 'this', 'that', 'our']);

/** Rank your cards for a purchase described in plain words. */
export async function rankCards(env, purchase) {
  if (!env.OPENAI_API_KEY) throw new Error('Add OPENAI_API_KEY to use Which card?');
  purchase = String(purchase || '').trim().slice(0, 300);
  if (!purchase) throw new Error('Say what you are buying');

  const cards = await yourCards(env.DB);
  if (!cards.length) throw new Error('No cards linked yet');

  // How your past purchases at the merchant were categorized (up to 3 words of 3+ letters as merchant guesses,
  // leaving out numbers and filler words: each one is a full scan of transactions)
  const words = [...new Set(purchase.toLowerCase().match(/[a-z0-9&']{3,}/g) || [])]
    .filter((w) => /[a-z]/.test(w) && !HINT_STOP_WORDS.has(w)).slice(0, 3);
  const history = [];
  for (const w of words) {
    const rows = await all(env.DB, `SELECT merchant, category, COUNT(*) AS n FROM transactions
      WHERE merchant LIKE ? AND category NOT IN (${NON_SPEND_SQL}) AND is_split IS NOT 1 GROUP BY merchant, category ORDER BY n DESC LIMIT 3`, `%${w}%`);
    history.push(...rows);
  }
  const hint = history.length
    ? `\n\nTheir past transactions that may be this merchant:\n${history.map((h) => `- ${h.merchant}: ${h.category} (${h.n}×)`).join('\n')}`
    : '';

  // One yes/no question per bonus rule: does this purchase qualify? Asked separately, so a rule is judged on its own
  // terms (its exclusions included) instead of against the card's other rules.
  // An "Other"-only rule with no merchant isn't a real bonus category: it's the base rate restated or a conditional
  // "everyday purchases" bonus (a day of the month, an optional setting). Older lookups saved those as rates; skip them.
  // Hand-kept catalog rules give categories or merchants, not both: fill in the missing fields first.
  for (const c of cards) if (c.card?.earn) {
    c.card = { ...c.card, earn: c.card.earn
      .map((e) => ({ ...e, categories: e.categories || [], merchants: e.merchants || [], note: e.note || '' }))
      .filter((e) => e.merchants.length || e.categories.some((x) => x !== 'Other')) };
  }
  const ruleQ = [];
  cards.forEach((c, ci) => (c.card?.earn || []).forEach((e, k) => ruleQ.push({ ci, k, name: `c${ci}r${k}` })));
  const questions = [
    { type: 'choice', name: 'category', instructions: 'Which spending category is this purchase?',
      choices: SPEND_CATEGORIES.map((c) => ({ value: c })) },
    ...ruleQ.map(({ ci, k, name }) => {
      const c = cards[ci]; const e = c.card.earn[k];
      return { type: 'predicate', name,
        instructions: `Does this purchase earn this ${c.card.name || c.name} bonus: "${ruleLabel(c.card, e)}. ${e.note}"? Answer no if the description excludes this kind of store or merchant, or if the bonus is for a named company or booking site and the purchase is from a different one (another airline, hotel or store does not count). Also answer no if the bonus only applies on certain days, needs an optional rewards setting or enrollment, or is a rotating or limited-time offer.` };
    }),
  ];

  const res = await fetch('https://api.openai.com/v1/decisions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: DECISIONS_MODEL,
      prompt_cache_key: 'which-card',
      input: [
        { role: 'developer', content: [{ type: 'input_text', text: 'A person is about to pay for the purchase below in the US with one of their cards. Each question asks which earn rate one card gives; card networks decide by how the merchant is coded (a superstore is not a grocery store, a warehouse club is not a grocery store).' }] },
        { role: 'user', content: [{ type: 'input_text', text: `What I'm buying: ${purchase}${hint}` }] },
      ],
      questions,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('openai decisions', res.status, JSON.stringify(data.error || data).slice(0, 500));
    throw new Error(res.status === 401 ? 'OpenAI rejected the API key' : res.status === 429 ? 'OpenAI is busy or out of credit. Try again later.'
      : res.status >= 500 ? 'Could not reach OpenAI. Try again.' : `OpenAI error ${res.status}${data.error?.message ? `: ${data.error.message}` : ''}`);
  }
  console.log('which-card usage', JSON.stringify(data.usage));
  const answers = Object.fromEntries((data.answers || []).map((a) => [a.name, a]));

  const category = answers.category?.type === 'choice' ? answers.category.choice : null;
  const ranking = cards.map((c) => {
    const base = { account_id: c.account_id, name: c.name, mask: c.mask, matched: !!c.card, issuer: c.card?.issuer || null };
    if (!c.card) {
      return { ...base, value_pct: 0, value_text: c.type === 'credit' ? 'No perks yet' : 'No rewards', reason: c.type === 'credit' ? 'No perks looked up for this card yet.' : 'Debit card: no rewards.', caveats: '' };
    }
    const baseRate = c.card.base ?? 1;
    const ci = cards.indexOf(c);
    // Each rule's chance of applying; the best rule above even odds wins, else the base rate
    const odds = c.card.earn.map((e, k) => ({ e, a: answers[`c${ci}r${k}`] }))
      .map(({ e, a }) => ({ e, p: a?.type === 'predicate' ? a.probability : null, refused: a?.type === 'refusal' }));
    // A category bonus also counts when the purchase's category matches it and the rule check leans that way (30%+)
    const applies = (o) => o.p != null && (o.p >= 0.5 || (o.p >= 0.3 && !o.e.merchants.length && o.e.categories.includes(category)));
    const pick = odds.filter((o) => applies(o) && o.e.rate > baseRate).sort((x, y) => y.e.rate - x.e.rate)[0]?.e || null;
    const rate = pick ? pick.rate : baseRate;
    const caveats = [];
    if (odds.some((o) => o.refused)) caveats.push('Some of this card’s bonuses couldn’t be judged, so they’re left out.');
    const pickP = odds.find((o) => o.e === pick)?.p;
    if (pick && pickP < 0.7) caveats.push('Not certain this bonus applies; it depends on how the store is coded.');
    // A better bonus that's a near miss: worth knowing
    const maybe = odds.filter((o) => o.p != null && o.p >= 0.3 && !applies(o) && o.e.rate > rate).sort((x, y) => y.e.rate - x.e.rate)[0]?.e;
    if (maybe) caveats.push(`Could earn ${ruleLabel(c.card, maybe)} if the store codes that way.`);
    if (c.card.foreignFee) caveats.push('Charges foreign transaction fees abroad.');
    return {
      ...base,
      value_pct: round(rate * (c.card.pointCents ?? 1)),
      value_text: valueText(c.card, rate),
      reason: pick ? `${ruleLabel(c.card, pick)}: ${pick.note}` : `No bonus applies, so the base rate: ${baseRate}${isCash(c.card) ? '%' : 'x'} on everything else.`,
      caveats: caveats.join(' '),
    };
  });
  ranking.sort((x, y) => y.value_pct - x.value_pct);

  const updated = cards.map((c) => c.card?.updated).filter(Boolean).sort().pop() || null;
  return { purchase, category: category ? `${category} · ${purchase}` : purchase, ranking, updated };
}

// ================= Instant answers (no AI) =================
// What a card earns on a charge, worked out from its saved rules: a merchant bonus when the merchant's name
// matches, else a category bonus for the charge's category (the card network's code first, when Plaid sent one),
// else the base rate. Used by the cheat sheet, the merchant search and each transaction's rewards line.

// Merchant category codes -> the category card issuers pay their bonuses on. Only codes that matter for
// bonuses; any other code leaves the app's category in charge. Superstores and warehouse clubs are
// Shopping: issuers don't count them as grocery stores.
const MCC_RANGES = [
  [5411, 5411, 'Groceries'], [5422, 5422, 'Groceries'], [5441, 5441, 'Groceries'], [5451, 5451, 'Groceries'], [5462, 5462, 'Groceries'],
  [5300, 5300, 'Shopping'], [5310, 5311, 'Shopping'], [5331, 5331, 'Shopping'], [5399, 5399, 'Shopping'],
  [5812, 5814, 'Dining'],
  [5541, 5542, 'Car'], [5172, 5172, 'Car'],
  [7832, 7832, 'Entertainment'], [7922, 7922, 'Entertainment'], [7991, 7991, 'Entertainment'], [7996, 7996, 'Entertainment'],
  [4111, 4111, 'Transport'], [4121, 4121, 'Transport'], [4131, 4131, 'Transport'],
  [3000, 3999, 'Travel'], [4511, 4511, 'Travel'], [7011, 7011, 'Travel'], [4722, 4722, 'Travel'], [4411, 4411, 'Travel'],
];
// With no code from Plaid (older charges, the search box), these names still code as superstores or warehouse clubs
const SUPERSTORES = /\b(walmart|wal-mart|target|costco|sam'?s club|bj'?s wholesale|meijer|super ?center)\b/i;
// How a code reads on a transaction ("coded as a superstore")
const MCC_WORDS = { Groceries: 'a grocery store', Shopping: 'a superstore or warehouse club', Dining: 'a restaurant', Car: 'a gas station',
  Entertainment: 'entertainment', Transport: 'transit or rideshare', Travel: 'travel' };

/** The category a charge earns card bonuses in, and whether the network's code decided it. */
export function bonusCategory(category, mcc, merchant) {
  const n = Number(mcc);
  const hit = mcc ? MCC_RANGES.find(([a, b]) => n >= a && n <= b)?.[2] : SUPERSTORES.test(merchant || '') ? 'Shopping' : null;
  return hit ? { category: hit, byCode: hit !== category, coded: MCC_WORDS[hit] } : { category, byCode: false, coded: null };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The rule's merchant that a charge's merchant names, as a whole word ("Max" isn't "Maxwell Cafe")
const merchantHit = (rule, merchant) => (merchant && (rule.merchants || []).find((m) => m && new RegExp(`(?<![a-z0-9])${escRe(m.toLowerCase())}(?![a-z0-9])`).test(merchant.toLowerCase()))) || null;
// A rule naming only "Other" isn't a real bonus (see rankCards)
const realRule = (e) => (e.merchants || []).length || (e.categories || []).some((x) => x !== 'Other');
const shortRule = (card, e, at) => `${e.rate}${isCash(card) ? '%' : 'x'} ${(e.merchants || []).length ? `at ${at || e.merchants.join(' or ')}` : `on ${(e.categories || []).join(', ')}`}`;

/**
 * What one of your cards (an entry from yourCards) earns on a charge.
 * Returns { pct, text, why } (pct = cents back per dollar) or null for a credit card with no perks yet.
 */
export function earnRate(c, { category, merchant, mcc }) {
  const card = c.card;
  if (!card) return c.type === 'credit' ? null : { pct: 0, text: 'No rewards', why: 'Debit card' };
  const rules = (card.earn || []).filter(realRule);
  const base = card.base ?? 1;
  const bc = bonusCategory(category, mcc, merchant);
  const byMerchant = rules.filter((e) => merchantHit(e, merchant)).sort((a, b) => b.rate - a.rate)[0];
  const byCat = rules.filter((e) => !(e.merchants || []).length && (e.categories || []).includes(bc.category)).sort((a, b) => b.rate - a.rate)[0];
  const pick = [byMerchant, byCat].filter((e) => e && e.rate > base).sort((a, b) => b.rate - a.rate)[0];
  const rate = pick ? pick.rate : base;
  // A category bonus the network's code took away (Walmart's groceries aren't a grocery store)
  const lost = !pick && bc.byCode && rules.some((e) => !(e.merchants || []).length && (e.categories || []).includes(category) && e.rate > base);
  const why = pick ? shortRule(card, pick, merchantHit(pick, merchant)) : lost ? `Base rate: coded as ${bc.coded}, not ${category.toLowerCase()}` : 'Base rate';
  return { pct: round(rate * (card.pointCents ?? 1)), text: valueText(card, rate), why, coded: bc.byCode ? bc.coded : null, bonus: Boolean(pick) };
}

/** Every card for one charge, best first; cards with no perks yet go last. */
export function rankFor(cards, what) {
  return cards.map((c) => ({ c, r: earnRate(c, what) }))
    .sort((a, b) => (b.r?.pct ?? -1) - (a.r?.pct ?? -1))
    .map(({ c, r }) => ({ account_id: c.account_id, name: c.name, mask: c.mask, pct: r?.pct ?? null, text: r?.text || 'No perks yet', why: r?.why || 'Tap Look up perks', bonus: Boolean(r?.bonus) }));
}

/**
 * Everything the Which card? page needs without asking a model: the best card per category (categories you
 * spend in, most first, plus any a card has a bonus on), merchant-only bonuses, and your merchants of the
 * last 12 months each with every card ranked, so typing a store shows the answer at once.
 */
export async function cardAnswers(env, cards) {
  const averages = await categoryAverages(env);
  const bonusCats = cards.flatMap((c) => (c.card?.earn || []).filter((e) => !(e.merchants || []).length).flatMap((e) => e.categories || []));
  const hidden = new Set(GROUPS.filter((g) => g.overview === false).flatMap((g) => g.cats));
  const cats = SPEND_CATEGORIES.filter((c) => !hidden.has(c) && (averages[c] > 0 || bonusCats.includes(c)))
    .sort((a, b) => (averages[b] || 0) - (averages[a] || 0));
  // Only categories where some card earns a bonus get a row; the rest are one "Everything else" row (each card's base rate)
  const categories = cats.map((category) => ({ category, ranking: rankFor(cards, { category }) }))
    .filter((x) => x.ranking.some((r) => r.bonus));
  categories.push({ category: 'Everything else', ranking: rankFor(cards, { category: null }) });

  const extras = cards.flatMap((c) => (c.card?.earn || []).filter((e) => (e.merchants || []).length && e.rate > (c.card.base ?? 1))
    .map((e) => ({ account_id: c.account_id, name: c.name, mask: c.mask, text: valueText(c.card, e.rate), pct: round(e.rate * (c.card.pointCents ?? 1)), merchants: e.merchants, note: e.note || '' })))
    .sort((a, b) => b.pct - a.pct);

  // Your merchants: their usual category and latest network code (one pass over a year of charges)
  const rows = await all(env.DB, `SELECT merchant, category, COUNT(*) AS n, MAX(mcc) AS mcc FROM transactions t
    WHERE t.date >= date('now', '-12 months') AND t.amount > 0 AND t.split_of IS NULL AND t.account_id <> 'partner'
      AND t.category NOT IN (${NON_SPEND_SQL}) AND t.merchant IS NOT NULL AND t.merchant <> ''
    GROUP BY merchant, category`);
  const byMerchant = new Map();
  for (const r of rows) {
    const m = byMerchant.get(r.merchant) || { merchant: r.merchant, n: 0, category: null, top: 0, mcc: null };
    m.n += r.n; if (r.n > m.top) { m.top = r.n; m.category = r.category; }
    m.mcc = m.mcc || r.mcc;
    byMerchant.set(r.merchant, m);
  }
  const merchants = [...byMerchant.values()].filter((m) => m.category !== P2P).sort((a, b) => b.n - a.n).slice(0, 400)
    .map((m) => ({ merchant: m.merchant, category: m.category, n: m.n, ranking: rankFor(cards, m) }));
  return { categories, extras, merchants };
}

/**
 * The rewards line on a transaction's sheet: what the card you paid with earned, and the best of your cards.
 * null when it doesn't apply (money in, non-spending, split charge, an account that isn't a card).
 */
export async function txRewards(env, id) {
  const t = await first(env.DB, 'SELECT id, account_id, amount, category, merchant, mcc, is_split FROM transactions WHERE id=?', id);
  if (!t || !(t.amount > 0) || t.is_split || NON_SPEND.includes(t.category) || t.category === P2P) return null;
  const cards = await yourCards(env.DB);
  const paid = cards.find((c) => c.account_id === t.account_id);
  if (!paid) return null;
  const what = { category: t.category, merchant: t.merchant, mcc: t.mcc };
  const mine = earnRate(paid, what);
  if (!mine) return null;
  const best = cards.filter((c) => c !== paid).map((c) => ({ c, r: earnRate(c, what) })).filter((x) => x.r)
    .sort((a, b) => b.r.pct - a.r.pct)[0];
  const earned = round(t.amount * mine.pct / 100);
  const out = { card: { name: paid.name, mask: paid.mask, ...mine }, earned, coded: mine.coded };
  // another card only when it's clearly better (half a point or more), not a few cents' nag
  if (best && best.r.pct - mine.pct >= 0.5) {
    out.better = { name: best.c.name, mask: best.c.mask, ...best.r, earned: round(t.amount * best.r.pct / 100) };
    out.missed = round(out.better.earned - earned);
  }
  return out;
}
