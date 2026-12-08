// "Which card?": ranks your cards for a purchase you describe, from the saved card perks (src/cards.js)
import { all } from './db.js';
import { matchCard, cardJson } from './cards.js';
import { savedPerks } from './research.js';
import { CATEGORIES } from './categories.js';

// OpenAI model; set OPENAI_MODEL (a [vars] entry or secret) to use another one
const DEFAULT_MODEL = 'gpt-5-mini';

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

const SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', description: 'What kind of purchase this is, in a few words' },
    ranking: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          account_id: { type: 'string' },
          value_pct: { type: 'number', description: 'Estimated value back, as a percent of the price' },
          value_text: { type: 'string', description: 'Short, e.g. "3% cash back" or "2x Delta miles (~2.4%)"' },
          reason: { type: 'string', description: 'One sentence: which saved perk applies' },
          caveats: { type: 'string', description: 'Conditions or catches, or an empty string' },
        },
        required: ['account_id', 'value_pct', 'value_text', 'reason', 'caveats'],
        additionalProperties: false,
      },
    },
  },
  required: ['category', 'ranking'],
  additionalProperties: false,
};

const INSTRUCTIONS = `You help one person choose which of their own cards to pay with. They describe a purchase; you rank every card below from best to worst for it.

Use only the saved perks given for each card (looked up from public sources). Don't add benefits from memory; if a card has no saved perks, treat it as earning nothing and say so in its caveats.
Compare cards by effective value: rate × pointCents gives cents back per dollar, so value_pct = rate × pointCents. Prefer the specific bonus that applies (merchant first, then category), else the card's base rate.
Exclusions are binding: if a bonus's note excludes this kind of store or merchant (for example grocery bonuses that exclude superstores, warehouse clubs or discount stores such as Walmart, Target or Costco), that bonus does not apply and the card earns its base rate. Never rank a card on a bonus you have to hope applies; give the rate you're confident of and mention the possible bonus in caveats.
Account for other conditions that change the answer: purchases made abroad or in a foreign currency (foreign fees), minimums, caps, and cards that a merchant may not accept.
Debit or checking accounts earn nothing unless saved perks say otherwise.
The app's spending categories are: ${CATEGORIES.join(', ')}. When the person's own past transactions at a merchant are given, trust that category over your guess.
Include every card exactly once, by its account_id. Keep reason to one plain sentence and caveats short.`;

/** Rank your cards for a purchase described in plain words. */
export async function rankCards(env, purchase) {
  if (!env.OPENAI_API_KEY) throw new Error('Add OPENAI_API_KEY to use Which card?');
  purchase = String(purchase || '').trim().slice(0, 300);
  if (!purchase) throw new Error('Say what you are buying');

  const cards = await yourCards(env.DB);
  if (!cards.length) throw new Error('No cards linked yet');

  // How your past purchases at the merchant were categorized (words of 3+ letters as merchant guesses)
  const words = [...new Set(purchase.toLowerCase().match(/[a-z0-9&']{3,}/g) || [])].slice(0, 6);
  const history = [];
  for (const w of words) {
    const rows = await all(env.DB, `SELECT merchant, category, COUNT(*) AS n FROM transactions
      WHERE merchant LIKE ? AND category NOT IN ('Income', 'Transfer') GROUP BY merchant, category ORDER BY n DESC LIMIT 3`, `%${w}%`);
    history.push(...rows);
  }

  // Stable part first (instructions + your cards): OpenAI reuses a repeated prompt start from its cache
  const cardText = JSON.stringify(cards.map((c) => ({
    account_id: c.account_id, name: c.official_name || c.name, kind: c.type === 'credit' ? 'credit card' : 'debit card',
    saved_perks: c.card,
  })), null, 1);
  const hint = history.length
    ? `\n\nTheir past transactions that may be this merchant:\n${history.map((h) => `- ${h.merchant}: ${h.category} (${h.n}×)`).join('\n')}`
    : '';

  const model = env.OPENAI_MODEL || DEFAULT_MODEL;
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      max_completion_tokens: 8000,
      // Reasoning models think less (much faster answers); other models don't take this setting
      ...(/^(gpt-5|o\d)/.test(model) ? { reasoning_effort: 'low' } : {}),
      response_format: { type: 'json_schema', json_schema: { name: 'card_ranking', strict: true, schema: SCHEMA } },
      messages: [
        { role: 'system', content: `${INSTRUCTIONS}\n\nTheir cards:\n${cardText}` },
        { role: 'user', content: `What I'm buying: ${purchase}${hint}` },
      ],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('openai', res.status, data.error?.message);
    throw new Error(res.status === 401 ? 'OpenAI rejected the API key' : res.status === 429 ? 'OpenAI is busy or out of credit. Try again later.' : 'Could not reach OpenAI. Try again.');
  }
  console.log('which-card usage', JSON.stringify(data.usage));

  const msg = data.choices?.[0]?.message;
  if (msg?.refusal) throw new Error('Could not rank cards for that. Try describing it differently.');
  let out;
  try { out = JSON.parse(msg?.content); } catch { throw new Error('Could not read the answer. Try again.'); }

  // Keep only your cards, each once, best first; any card left out goes at the bottom
  const byId = new Map(cards.map((c) => [c.account_id, c]));
  const seen = new Set();
  const ranking = [];
  for (const r of out.ranking || []) {
    const c = byId.get(r.account_id);
    if (!c || seen.has(r.account_id)) continue;
    seen.add(r.account_id);
    ranking.push({ ...r, name: c.name, mask: c.mask, matched: !!c.card, issuer: c.card?.issuer || null });
  }
  // (the model's order stands: it already weighs caveats such as a merchant not taking Amex)
  for (const c of cards) {
    if (!seen.has(c.account_id)) ranking.push({ account_id: c.account_id, name: c.name, mask: c.mask, matched: !!c.card,
      value_pct: 0, value_text: '—', reason: 'Not ranked.', caveats: '' });
  }
  const updated = cards.map((c) => c.card?.updated).filter(Boolean).sort().pop() || null;
  return { purchase, category: out.category, ranking, updated };
}
