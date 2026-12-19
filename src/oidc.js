// ---- Sign in with Pocket ID (OpenID Connect) ----
// The Worker is its own OIDC client: /auth/login sends you to Pocket ID (authorization code + PKCE),
// /auth/callback checks the ID token it returns and, if your email is verified and on ALLOWED_EMAILS, sets a signed
// session cookie that every /api request then accepts. Nothing is stored server-side: rotating
// SESSION_SECRET signs everyone out.
//
// Config (secrets): OIDC_ISSUER (e.g. https://id.example.com), OIDC_CLIENT_ID, OIDC_CLIENT_SECRET,
// SESSION_SECRET (random, 32+ chars), ALLOWED_EMAILS (comma-separated). The Pocket ID client's
// callback URL is <app origin>/auth/callback.

const SESSION_DAYS = 30;          // the home-screen app should stay signed in
const FLOW_MINUTES = 10;          // time allowed between leaving for Pocket ID and coming back

export const oidcEnabled = (env) => Boolean(env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET && env.SESSION_SECRET);

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64uEncode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDecode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const randomToken = (n = 32) => b64uEncode(crypto.getRandomValues(new Uint8Array(n)));

// ---- signed cookies ----
const hmacKey = (env) => crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function seal(env, data) {
  const body = b64uEncode(enc.encode(JSON.stringify(data)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body));
  return `${body}.${b64uEncode(sig)}`;
}

async function unseal(env, value) {
  const [body, sig] = (value || '').split('.');
  if (!body || !sig) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(env), b64uDecode(sig), enc.encode(body)))) return null;
    const data = JSON.parse(dec.decode(b64uDecode(body)));
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
}

// __Host- cookies need https; plain http (local dev on 127.0.0.1) gets the bare name
const cookieName = (url, base) => (url.protocol === 'https:' ? `__Host-${base}` : base);

function readCookie(req, name) {
  for (const part of (req.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function setCookie(url, base, value, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url, base)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// ---- the provider ----
// Pocket ID down or unreachable: marked so the handlers show a friendly page instead of an error
const unreachable = (e) => Object.assign(e instanceof Error ? e : new Error(e), { unavailable: true });

let discovery = { at: 0, issuer: null, doc: null };
async function provider(env) {
  if (discovery.issuer !== env.OIDC_ISSUER || Date.now() - discovery.at > 3600e3) {
    try {
      const r = await fetch(`${env.OIDC_ISSUER.replace(/\/$/, '')}/.well-known/openid-configuration`);
      if (!r.ok) throw new Error(`Pocket ID discovery failed (${r.status})`);
      discovery = { at: Date.now(), issuer: env.OIDC_ISSUER, doc: await r.json() };
    } catch (e) { throw unreachable(e); }
  }
  return discovery.doc;
}

let jwks = { at: 0, uri: null, keys: [] };
const ALGS = {
  RS256: { import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verify: { name: 'RSASSA-PKCS1-v1_5' } },
  ES256: { import: { name: 'ECDSA', namedCurve: 'P-256' }, verify: { name: 'ECDSA', hash: 'SHA-256' } },
  EdDSA: { import: { name: 'Ed25519' }, verify: { name: 'Ed25519' } },
};
async function signingKey(doc, kid, alg) {
  const fresh = Date.now() - jwks.at < 3600e3 && jwks.uri === doc.jwks_uri;
  if (!fresh || !jwks.keys.some((k) => k.kid === kid)) {
    let keys;
    try {
      const r = await fetch(doc.jwks_uri);
      if (!r.ok) throw new Error(`Pocket ID keys request failed (${r.status})`);
      keys = (await r.json()).keys || [];
    } catch (e) { throw unreachable(e); }
    jwks = { at: Date.now(), uri: doc.jwks_uri, keys };
  }
  const jwk = jwks.keys.find((k) => k.kid === kid) || (jwks.keys.length === 1 ? jwks.keys[0] : null);
  return jwk ? crypto.subtle.importKey('jwk', jwk, ALGS[alg].import, false, ['verify']) : null;
}

/** The ID token's claims if its signature, issuer, audience, expiry and nonce all check out, else throws. */
async function verifyIdToken(env, doc, token, nonce) {
  const [h, p, s] = (token || '').split('.');
  const header = JSON.parse(dec.decode(b64uDecode(h)));
  const claims = JSON.parse(dec.decode(b64uDecode(p)));
  if (!ALGS[header.alg]) throw new Error(`Unsupported ID token algorithm ${header.alg}`);
  const check = async () => {
    const key = await signingKey(doc, header.kid, header.alg);
    return Boolean(key) && crypto.subtle.verify(ALGS[header.alg].verify, key, b64uDecode(s), enc.encode(`${h}.${p}`));
  };
  // a failure with keys cached a while ago may just be a rotated key: fetch the keys again once
  let ok = await check();
  if (!ok && Date.now() - jwks.at > 60e3) { jwks.at = 0; ok = await check(); }
  if (!ok) throw new Error('ID token signature is not valid');
  const aud = [].concat(claims.aud || []);
  if (claims.iss !== doc.issuer) throw new Error('ID token is from another issuer');
  if (!aud.includes(env.OIDC_CLIENT_ID)) throw new Error('ID token is for another app');
  if (!(claims.exp * 1000 > Date.now() - 60e3)) throw new Error('ID token has expired');
  if (claims.nonce !== nonce) throw new Error('ID token does not match this sign-in');
  return claims;
}

// Personal database assignments are also allowed to authenticate. The API
// separately requires an explicit database mapping for every email.
const allowedEmails = (env) => [env.ALLOWED_EMAILS || '', env.OWNER_EMAIL || '', env.PARTNER_EMAIL || '']
  .flatMap((value) => value.split(',')).map((e) => e.trim().toLowerCase()).filter(Boolean);

/** The signed-in email from the session cookie, or null. */
export async function sessionUser(req, env) {
  if (!oidcEnabled(env)) return null;
  const s = await unseal(env, readCookie(req, cookieName(new URL(req.url), 'budget_session')));
  // re-check the allowlist so removing an email locks it out without rotating SESSION_SECRET
  return s && allowedEmails(env).includes(s.email) ? s.email : null;
}

// Where to land after signing in: only an in-app path, never another site (no // or backslash).
// Old links carried a #/ route; those become the same path.
const safeNext = (v) => {
  const p = String(v || '').replace(/^#(?=\/)/, '');
  return /^\/(?!\/)[\w\-/?=&%.+:!*'(),~]*$/.test(p) ? p : '/';
};

function page(status, title, text) {
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Budget</title><style>body{font-family:-apple-system,Segoe UI,sans-serif;max-width:420px;margin:15vh auto;padding:0 24px;color:#1b1b18}
a{color:#2f5bd3}</style></head><body><h1 style="font-size:20px;font-weight:600">${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Back to Budget</a></p></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Handles /auth/login, /auth/callback and /auth/logout. */
export async function handleAuth(req, env, url) {
  if (!oidcEnabled(env)) {
    // names only, never values: which settings are still missing or empty
    const missing = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'SESSION_SECRET'].filter((k) => !env[k]);
    return page(404, 'Pocket ID sign-in is off', `Missing or empty: ${missing.join(', ')}.`);
  }
  const redirectUri = `${url.origin}/auth/callback`;

  const unavailable = (e) => {
    console.error('oidc provider', e);
    return page(502, 'Sign-in is unavailable', "Couldn't reach the sign-in service. Try again in a minute.");
  };

  if (url.pathname === '/auth/login' && req.method === 'GET') {
    let doc;
    try { doc = await provider(env); } catch (e) { return unavailable(e); }
    const flow = { state: randomToken(), nonce: randomToken(), verifier: randomToken(48), next: safeNext(url.searchParams.get('next')), exp: Date.now() + FLOW_MINUTES * 60e3 };
    const challenge = b64uEncode(await crypto.subtle.digest('SHA-256', enc.encode(flow.verifier)));
    const to = new URL(doc.authorization_endpoint);
    to.search = new URLSearchParams({
      response_type: 'code', client_id: env.OIDC_CLIENT_ID, redirect_uri: redirectUri, scope: 'openid email profile',
      state: flow.state, nonce: flow.nonce, code_challenge: challenge, code_challenge_method: 'S256',
    });
    return new Response(null, { status: 302, headers: { Location: to.toString(), 'Set-Cookie': setCookie(url, 'budget_oidc', await seal(env, flow), FLOW_MINUTES * 60), 'Cache-Control': 'no-store' } });
  }

  if (url.pathname === '/auth/callback' && req.method === 'GET') {
    const flow = await unseal(env, readCookie(req, cookieName(url, 'budget_oidc')));
    if (url.searchParams.get('error')) return page(400, 'Sign-in was cancelled', url.searchParams.get('error_description') || url.searchParams.get('error'));
    if (!flow || flow.state !== url.searchParams.get('state')) return page(400, 'Sign-in expired', 'Start again from Budget; the sign-in has to finish within 10 minutes in the same browser.');
    try {
      const doc = await provider(env);
      const r = await fetch(doc.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${encodeURIComponent(env.OIDC_CLIENT_ID)}:${encodeURIComponent(env.OIDC_CLIENT_SECRET)}`)}` },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: redirectUri, code_verifier: flow.verifier }),
      }).catch((e) => { throw unreachable(e); });
      const tokens = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(tokens.error_description || tokens.error || `token request failed (${r.status})`);
      const claims = await verifyIdToken(env, doc, tokens.id_token, flow.nonce);
      const email = String(claims.email || '').toLowerCase();
      if (!email || !allowedEmails(env).includes(email)) {
        return page(403, 'Not allowed', `${email || 'This Pocket ID account'} isn't on Budget's list of allowed emails (ALLOWED_EMAILS).`);
      }
      // only an email Pocket ID has confirmed belongs to this account
      if (claims.email_verified !== true) {
        return page(403, 'Email not verified', `Pocket ID hasn't verified ${email} yet. Verify your email in Pocket ID, then sign in again.`);
      }
      const session = await seal(env, { email, exp: Date.now() + SESSION_DAYS * 864e5 });
      const headers = new Headers({ Location: flow.next, 'Cache-Control': 'no-store' });
      headers.append('Set-Cookie', setCookie(url, 'budget_session', session, SESSION_DAYS * 86400));
      headers.append('Set-Cookie', setCookie(url, 'budget_oidc', '', 0));
      return new Response(null, { status: 302, headers });
    } catch (e) {
      if (e.unavailable) return unavailable(e);
      console.error('oidc callback', e);
      return page(502, 'Sign-in failed', e.message);
    }
  }

  // POST only, so another site can't sign you out with a link or an image
  if (url.pathname === '/auth/logout' && req.method === 'POST') {
    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json', 'Set-Cookie': setCookie(url, 'budget_session', '', 0) } });
  }
  return page(404, 'Not found', 'There is no page here.');
}
