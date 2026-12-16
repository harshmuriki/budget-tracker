// ---- Web Push: notifications on your phone (iPhone: the app added to the Home Screen, iOS 16.4+) ----
// Standard Web Push with no library: a VAPID key pair (made on first use, kept in push_keys; the private
// half never leaves the Worker), one row per device in push_subs, and each message encrypted for its device
// (RFC 8291, aes128gcm) and signed with the VAPID key (RFC 8292). A device that's gone (404/410) is dropped.
import { all, first, nowIso, localDate, NOT_REFUNDED, NOT_EXCLUDED } from './db.js';
import { NON_SPEND_SQL } from './categories.js';

const enc = new TextEncoder();
const b64u = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

/** The VAPID key pair: { publicKey (base64url, 65-byte raw point), privateJwk }. Made once, then reused. */
export async function vapidKeys(db) {
  let row = await first(db, 'SELECT public_key, private_jwk FROM push_keys WHERE id = 1');
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', pair.publicKey));
    const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
    // two first requests at once: the first one in wins, both read it back
    await db.prepare('INSERT OR IGNORE INTO push_keys (id, public_key, private_jwk, created_at) VALUES (1, ?, ?, ?)').bind(pub, jwk, nowIso()).run();
    row = await first(db, 'SELECT public_key, private_jwk FROM push_keys WHERE id = 1');
  }
  return { publicKey: row.public_key, privateJwk: JSON.parse(row.private_jwk) };
}

// The signed token a push service checks (RFC 8292): who sends (sub), for which service (aud), until when
export async function vapidAuth(keys, endpoint, subject) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// The message, encrypted so only that device can read it (RFC 8291, one aes128gcm record)
export async function encrypt(sub, payload) {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // the payload, then 0x02: the last (and only) record, no padding
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/** Your devices with notifications on. */
export const pushDevices = (db) => all(db, 'SELECT endpoint, p256dh, auth, origin FROM push_subs');

/**
 * Send one notification to every device: { title, body, url (opened on tap), tag (a newer one with the
 * same tag replaces it) }. Returns { sent, dropped }.
 */
export async function sendPush(env, msg, devices = null) {
  const subs = devices || await pushDevices(env.DB);
  if (!subs.length) return { sent: 0, dropped: 0 };
  const keys = await vapidKeys(env.DB);
  const payload = JSON.stringify({ title: msg.title, body: msg.body || '', url: msg.url || '/', tag: msg.tag || null });
  let sent = 0;
  let dropped = 0;
  for (const s of subs) {
    // Apple wants a contact: your alert address if there is one, else the app's own address
    const subject = env.ALERT_EMAIL ? `mailto:${env.ALERT_EMAIL}` : s.origin;
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await vapidAuth(keys, s.endpoint, subject),
          'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
          TTL: String(msg.ttl ?? 12 * 3600), Urgency: msg.urgency || 'normal', ...(msg.tag ? { Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
        },
        body: await encrypt(s, payload),
      });
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run();
        dropped++;
      } else if (!res.ok) {
        console.error('push', res.status, (await res.text()).slice(0, 200));
      } else sent++;
    } catch (e) { console.error('push', e.message); }
  }
  return { sent, dropped };
}

/** Save this device ({ endpoint, keys: { p256dh, auth } } from PushManager.subscribe). */
export async function savePushDevice(db, body, origin) {
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : '';
  const p256dh = body?.keys?.p256dh;
  const auth = body?.keys?.auth;
  if (!/^https:\/\/[^/\s]+\//.test(endpoint) || endpoint.length > 1000) throw Object.assign(new Error('Not a push subscription'), { status: 400 });
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) {
    throw Object.assign(new Error('Not a push subscription'), { status: 400 });
  }
  await db.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, origin, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin`)
    .bind(endpoint, p256dh, auth, origin, nowIso()).run();
  return { ok: true };
}

// The hour it is where you are (0–23)
export function localHour(env, d = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: env.TIMEZONE || 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(d));
}

/** The nightly check-in: today's charges, sent once a day at the hour in settings (nightlyHour). */
export async function nightlyCheckIn(env, s, { force = false } = {}) {
  const today = localDate(env);
  if (!force && (s.pushNightly !== '1' || localHour(env) !== Number(s.nightlyHour || 22))) return null;
  const key = `nightly:${today}`;
  if (!force && await first(env.DB, 'SELECT 1 FROM alerts_sent WHERE key = ?', key)) return null;
  const devices = await pushDevices(env.DB);
  if (!devices.length) return null;
  // charges dated today on your cards and bank accounts (a split charge counts once)
  const r = await first(env.DB,
    `SELECT COUNT(DISTINCT COALESCE(t.split_of, t.id)) AS n, ROUND(COALESCE(SUM(t.amount), 0), 2) AS total
     FROM transactions t JOIN accounts a ON a.account_id = t.account_id
     WHERE a.hidden = 0 AND a.type IN ('credit', 'depository') AND t.date = ? AND t.amount > 0
       AND t.category NOT IN (${NON_SPEND_SQL}) AND ${NOT_REFUNDED} AND ${NOT_EXCLUDED}`, today);
  const money = '$' + Number(r.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const out = await sendPush(env, {
    title: 'Check today\'s spending',
    body: r.n ? `${r.n} charge${r.n > 1 ? 's' : ''} today, ${money}. Tap to review.` : 'No charges came in today. Tap to check Activity.',
    url: `/activity?from=${today}`, tag: 'nightly',
  }, devices);
  if (!force) await env.DB.prepare('INSERT OR REPLACE INTO alerts_sent (key, sent_at) VALUES (?, ?)').bind(key, nowIso()).run();
  return out;
}
