// ---- Plaid webhooks: Plaid calls /api/plaid/webhook when a connection has news ----
// New transactions sync right away (instead of waiting for the 2-hour cron, which stays as a backup), and a
// bank that needs you to log in again is flagged at once. Every call is verified: Plaid signs a JWT
// (Plaid-Verification header, ES256) whose request_body_sha256 claim must match the body we received.
import { plaid, RECONNECT_CODES, EXPIRING } from './plaid.js';
import { syncItem, getItem, refreshExtras } from './sync.js';
import { checkAlerts } from './email.js';
import { all } from './db.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

const keys = new Map(); // key id -> Plaid's public key (JWK)

async function verified(env, token, body) {
  try {
    const [h, p, s] = (token || '').split('.');
    const header = JSON.parse(dec.decode(b64u(h)));
    if (header.alg !== 'ES256' || !header.kid) return false;
    if (!keys.has(header.kid)) keys.set(header.kid, (await plaid(env, '/webhook_verification_key/get', { key_id: header.kid })).key);
    const jwk = keys.get(header.kid);
    if (!jwk || jwk.expired_at) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64u(s), enc.encode(`${h}.${p}`)))) return false;
    const claims = JSON.parse(dec.decode(b64u(p)));
    if (!(Date.now() / 1000 - claims.iat < 300)) return false; // at most 5 minutes old
    const got = enc.encode(hex(await crypto.subtle.digest('SHA-256', enc.encode(body))));
    const want = enc.encode(String(claims.request_body_sha256 || ''));
    return got.length === want.length && crypto.subtle.timingSafeEqual(got, want);
  } catch { return false; }
}

async function handle(env, item, msg) {
  const db = env.DB;
  const code = `${msg.webhook_type}:${msg.webhook_code}`;
  if (code === 'TRANSACTIONS:SYNC_UPDATES_AVAILABLE') {
    const r = await syncItem(env, item, { maxPages: 3 });
    await checkAlerts(env, r.added).catch((e) => console.error('alerts', e));
  } else if (code === 'ITEM:ERROR' && RECONNECT_CODES.has(msg.error?.error_code)) {
    await db.prepare("UPDATE items SET status='reconnect', last_error=? WHERE item_id=?")
      .bind(String(msg.error.error_message || msg.error.error_code).slice(0, 300), item.item_id).run();
  } else if (code === 'ITEM:PENDING_EXPIRATION' || code === 'ITEM:PENDING_DISCONNECT') {
    await db.prepare("UPDATE items SET status='reconnect', last_error=? WHERE item_id=?")
      .bind(EXPIRING, item.item_id).run();
  } else if (code === 'ITEM:LOGIN_REPAIRED') {
    await db.prepare("UPDATE items SET status='ok', last_error=NULL WHERE item_id=?").bind(item.item_id).run();
  } else if (['HOLDINGS:DEFAULT_UPDATE', 'INVESTMENTS_TRANSACTIONS:DEFAULT_UPDATE'].includes(code) && item.kind === 'investments') {
    await syncItem(env, item);
  } else if (['HOLDINGS:DEFAULT_UPDATE', 'INVESTMENTS_TRANSACTIONS:DEFAULT_UPDATE', 'LIABILITIES:DEFAULT_UPDATE', 'TRANSACTIONS:RECURRING_TRANSACTIONS_UPDATE'].includes(code)) {
    await refreshExtras(env, item, { force: true });
  }
}

/** POST /api/plaid/webhook (no sign-in: Plaid's signature is the check) */
export async function plaidWebhook(req, env, ctx, people = [env]) {
  const body = await req.text();
  if (!(await verified(env, req.headers.get('Plaid-Verification'), body))) return new Response('Unverified', { status: 401 });
  let msg;
  try { msg = JSON.parse(body); } catch { return new Response('Bad body', { status: 400 }); }
  const matches = [];
  if (msg.item_id) for (const person of people) {
    const item = await getItem(person, msg.item_id);
    if (item) matches.push({ person, item });
  }
  // An item must have exactly one owner. Refuse ambiguous mappings.
  if (matches.length === 1) {
    const { person, item } = matches[0];
    ctx.waitUntil(handle(person, item, msg).catch((e) => console.error('webhook', msg.webhook_type, msg.webhook_code, e)));
  }
  return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
}

/** The webhook URL for an origin, or null where Plaid can't reach it (local dev over http). */
export const webhookUrl = (origin) => (/^https:\/\//.test(origin) ? `${origin}/api/plaid/webhook` : null);

/** Point every connection's webhook at this app (once per connection; repeats only if the URL changes). */
export async function ensureWebhooks(env, origin) {
  const url = webhookUrl(origin);
  if (!url) return [];
  const errors = [];
  for (const it of await all(env.DB, 'SELECT * FROM items WHERE webhook IS NOT ? OR webhook IS NULL', url)) {
    try {
      await plaid(env, '/item/webhook/update', { access_token: it.access_token, webhook: url });
      await env.DB.prepare('UPDATE items SET webhook=? WHERE item_id=?').bind(url, it.item_id).run();
    } catch (e) { errors.push(`webhook ${it.institution}: ${e.message}`); }
  }
  return errors;
}
