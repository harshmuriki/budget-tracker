const HOSTS = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' };

export class PlaidError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

export async function plaid(env, path, body = {}) {
  const res = await fetch((HOSTS[env.PLAID_ENV] || HOSTS.production) + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new PlaidError(json.error_code || res.status, json.error_message || 'Plaid request failed');
  return json;
}

// Errors that mean the user has to reconnect the bank in Plaid Link (update mode).
// (PENDING_EXPIRATION is a webhook, not an error: src/webhooks.js handles it.)
export const RECONNECT_CODES = new Set([
  'ITEM_LOGIN_REQUIRED', 'ITEM_LOCKED', 'INVALID_CREDENTIALS', 'ACCESS_NOT_GRANTED', 'NO_ACCOUNTS', 'USER_PERMISSION_REVOKED',
]);

// Set by the PENDING_EXPIRATION / PENDING_DISCONNECT webhooks. The connection still works until then, so a
// successful sync keeps this warning (and the Reconnect button) until you reconnect.
export const EXPIRING = 'The bank will stop sharing data soon: reconnect to keep it syncing';
