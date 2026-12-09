// Looks up each of your cards' public benefits on the web (OpenAI's web search) and saves them in card_perks.
// The hand-kept entries in src/cards.js stay as the fallback when a lookup fails or finds nothing.
// Only public information: card-linked offers (Amex Offers and the like) sit behind the bank's login.
import { all, nowIso } from './db.js';
import { CATEGORIES, NON_SPEND } from './categories.js';
import { matchCard } from './cards.js';

// GPT-6 models only: Luna is the cheapest and supports web search. OPENAI_MODEL can name another GPT-6 model.
const DEFAULT_MODEL = 'gpt-6-luna';
export const STALE_DAYS = 30; // the daily job re-checks a card once its perks are this old
export const RETRY_DAYS = 7; // and waits this long after a failed lookup before trying again (each try is a paid search)

const SPEND_CATEGORIES = CATEGORIES.filter((c) => !NON_SPEND.includes(c));
const num = { type: ['number', 'null'] };
const SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean', description: 'false if you could not identify this exact card product' },
    issuer: { type: 'string' },
    name: { type: 'string', description: 'The card product name as the issuer writes it' },
    network: { type: 'string' },
    annualFee: { ...num, description: 'Dollars per year; 0 if none' },
    foreignFee: { type: ['boolean', 'null'], description: 'true if it charges foreign transaction fees' },
    unit: { type: 'string', description: '"cash back", or the points/miles currency, e.g. "Delta miles"' },
    pointCents: { ...num, description: 'Typical value of one point or mile in US cents (1 for cash back)' },
    base: { ...num, description: 'Earn rate on all other purchases' },
    earn: {
      type: 'array',
      description: 'Every bonus earn rate',
      items: {
        type: 'object',
        properties: {
          rate: { type: 'number', description: 'Per dollar, in the card\'s unit (3 means 3% or 3x)' },
          categories: { type: 'array', items: { type: 'string', enum: SPEND_CATEGORIES } },
          merchants: { type: 'array', items: { type: 'string' }, description: 'Specific merchants or portals, as they appear on a statement' },
          note: { type: 'string', description: 'What qualifies and what is excluded, caps, how long it lasts' },
        },
        required: ['rate', 'categories', 'merchants', 'note'],
        additionalProperties: false,
      },
    },
    perks: { type: 'array', items: { type: 'string' }, description: 'Statement credits, partner discounts, insurance, status, lounge access and other standing benefits, one per line' },
    sources: { type: 'array', items: { type: 'string' }, description: 'URLs you used' },
  },
  required: ['found', 'issuer', 'name', 'network', 'annualFee', 'foreignFee', 'unit', 'pointCents', 'base', 'earn', 'perks', 'sources'],
  additionalProperties: false,
};

const INSTRUCTIONS = `You research the current, publicly listed benefits of one US credit or debit card.
Search the web. Prefer the issuer's own card page and benefit terms; use well-known review sites only to fill gaps, and the most recent information when sources disagree.
Report every bonus earn rate with what qualifies and what doesn't, the base rate, annual fee, foreign transaction fee, and every standing perk: statement credits, partner discounts, insurance and protections, status, lounge access.
Map each bonus to the app's categories where one fits (${SPEND_CATEGORIES.join(', ')}); bonuses tied to a merchant, airline, hotel brand or booking portal go in merchants instead.
Earn lists only bonuses that apply every day by default. A bonus limited to certain days (e.g. the first of the month), one that needs an optional rewards setting chosen, enrolled or activated, or one that rotates by quarter goes in perks as a sentence instead.
Skip limited-time sign-up bonuses and offers that need logging in to the bank. If you can't tell which exact product this is, set found to false.`;

/** Research one account's card on the web. Returns the perks object (the catalog's shape plus sources). */
export async function researchCard(env, account) {
  if (!env.OPENAI_API_KEY) throw new Error('Add OPENAI_API_KEY to look up card perks');
  const model = /^gpt-6/.test(env.OPENAI_MODEL || '') ? env.OPENAI_MODEL : DEFAULT_MODEL;
  const known = matchCard(account); // a hint, so the search starts from the right product
  // A product you picked on the Which card? page is a fact, not a guess from the name
  const hint = !known ? '' : account.card_product ? `\nThe owner says this card is the ${known.name} from ${known.issuer}. Look up that product.`
    : `\nProbably: ${known.name} from ${known.issuer}`;
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions: INSTRUCTIONS,
      input: `Card: ${account.official_name || account.name}\nBank as reported by the account link: ${account.institution || 'unknown'}\nAccount type: ${account.type}${account.subtype ? ` (${account.subtype})` : ''}${hint}`,
      tools: [{ type: 'web_search' }],
      reasoning: { effort: 'low' }, // every GPT-6 model takes it; low keeps lookups quick and cheap
      text: { format: { type: 'json_schema', name: 'card_perks', strict: true, schema: SCHEMA } },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('openai research', res.status, data.error?.message);
    throw new Error(res.status === 401 ? 'OpenAI rejected the API key' : res.status === 429 ? 'OpenAI is busy or out of credit. Try again later.'
      : `OpenAI error ${res.status}${data.error?.message ? `: ${data.error.message}` : ''}`);
  }
  console.log('card research usage', account.account_id, JSON.stringify(data.usage));

  // The answer is the last message's text; its web citations are extra sources
  const msg = [...(data.output || [])].reverse().find((o) => o.type === 'message');
  const part = msg?.content?.find((c) => c.type === 'output_text');
  if (!part) throw new Error(msg?.content?.find((c) => c.type === 'refusal') ? 'The lookup was refused' : 'No answer from the lookup');
  let out;
  try { out = JSON.parse(part.text); } catch { throw new Error(data.status === 'incomplete' ? 'The lookup was cut off before it finished' : 'The lookup gave an unreadable answer'); }
  const cited = (part.annotations || []).filter((a) => a.type === 'url_citation').map((a) => a.url);
  // Sources: bare links only (the model sometimes adds a description after the URL), no tracking parameters
  const clean = (u) => {
    const s = String(u).trim().split(/\s/)[0];
    try { const x = new URL(s); [...x.searchParams.keys()].filter((k) => k.startsWith('utm_')).forEach((k) => x.searchParams.delete(k)); return x.href; } catch { return s; }
  };
  out.sources = [...new Set([...(out.sources || []), ...cited].map(clean))].filter((u) => /^https?:\/\/\S+$/.test(u)).slice(0, 8);
  // An "Other"-only entry with no merchant is either the base rate restated or a conditional bonus on
  // "everyday purchases" (a day of the month, an optional setting); the latter is kept as a perk line, not a rate
  const vague = (e) => !e.merchants.length && e.categories.every((c) => c === 'Other');
  out.perks = [...(out.perks || []), ...(out.earn || []).filter((e) => vague(e) && e.rate !== out.base && e.note).map((e) => e.note)];
  out.earn = (out.earn || []).filter((e) => e.rate > 0 && !vague(e));
  return out;
}

/** Look up the given accounts (all your cards when none are given) and save what's found. */
export async function refreshPerks(env, { accountIds = null, onlyStale = false } = {}) {
  const accounts = await all(env.DB, `SELECT a.account_id, a.name, a.official_name, a.type, a.subtype, a.card_product,
      i.institution, p.fetched_at, p.error, p.tried_at
    FROM accounts a LEFT JOIN items i ON i.item_id=a.item_id LEFT JOIN card_perks p ON p.account_id=a.account_id
    WHERE a.hidden=0 AND a.type='credit'`);
  const cutoff = new Date(Date.now() - STALE_DAYS * 864e5).toISOString();
  const retryCutoff = new Date(Date.now() - RETRY_DAYS * 864e5).toISOString();
  // Stale: never looked up or older than STALE_DAYS, unless the last try failed within RETRY_DAYS
  const stale = (a) => (!a.fetched_at || a.fetched_at < cutoff) && !(a.error && a.tried_at && a.tried_at > retryCutoff);
  const todo = accounts.filter((a) => (!accountIds || accountIds.includes(a.account_id)) && (!onlyStale || stale(a)));

  const results = await Promise.allSettled(todo.map((a) => researchCard(env, a)));
  const stmts = [];
  const report = [];
  const now = nowIso();
  results.forEach((r, i) => {
    const a = todo[i];
    if (r.status === 'fulfilled' && r.value.found) {
      stmts.push(env.DB.prepare(`INSERT INTO card_perks (account_id, data, fetched_at, error, tried_at) VALUES (?, ?, ?, NULL, ?)
        ON CONFLICT(account_id) DO UPDATE SET data=excluded.data, fetched_at=excluded.fetched_at, error=NULL, tried_at=excluded.tried_at`)
        .bind(a.account_id, JSON.stringify(r.value), now, now));
      report.push({ account_id: a.account_id, ok: true });
    } else {
      // Keep the last good lookup; just note what went wrong
      const error = r.status === 'rejected' ? r.reason.message : 'Could not identify this card';
      console.error('card research', a.account_id, error);
      stmts.push(env.DB.prepare(`INSERT INTO card_perks (account_id, data, fetched_at, error, tried_at) VALUES (?, NULL, NULL, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET error=excluded.error, tried_at=excluded.tried_at`).bind(a.account_id, error, now));
      report.push({ account_id: a.account_id, ok: false, error });
    }
  });
  if (stmts.length) await env.DB.batch(stmts);
  return report;
}

/** Saved web lookups by account. */
export async function savedPerks(db) {
  const rows = await all(db, 'SELECT account_id, data, fetched_at, error FROM card_perks');
  return Object.fromEntries(rows.map((r) => [r.account_id, { ...r, data: r.data ? JSON.parse(r.data) : null }]));
}
