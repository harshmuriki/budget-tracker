// "Which card?": ranks your cards for a purchase you describe, from their perks (web lookup, else src/cards.js)
import { all } from './db.js';
import { matchCard, cardJson } from './cards.js';
import { savedPerks } from './research.js';
import { CATEGORIES, NON_SPEND, NON_SPEND_SQL } from './categories.js';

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
