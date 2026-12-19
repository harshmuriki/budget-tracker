import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto, timingSafeEqual } from 'node:crypto';

globalThis.crypto ||= webcrypto;
// Cloudflare Workers expose this comparison on SubtleCrypto; Node exposes it on crypto.
globalThis.crypto.subtle.timingSafeEqual ||= timingSafeEqual;
const { default: worker } = await import('../src/index.js');
const { ensureSchema } = await import('../src/db.js');
const temp = mkdtempSync(join(tmpdir(), 'budget-isolation-'));
after(() => rmSync(temp, { recursive: true, force: true }));

class SQLiteD1 {
  constructor(path) { this.path = path; }
  execute(statements) {
    const child = spawnSync('python3', ['test/sqlite_bridge.py'], {
      input: JSON.stringify({ path: this.path, statements }), encoding: 'utf8',
    });
    if (child.error) throw child.error;
    const result = JSON.parse(child.stdout);
    if (result.error) throw new Error(result.error);
    return result.results;
  }
  prepare(sql) {
    const db = this;
    return new class {
      sql = sql;
      args = [];
      bind(...args) { this.args = args; return this; }
      async all() { return db.execute([this])[0]; }
      async run() { return db.execute([this])[0]; }
      async first(column) { const row = (await this.all()).results[0] || null; return column ? row?.[column] ?? null : row; }
    }();
  }
  async batch(statements) { return this.execute(statements); }
}

const ownerDB = new SQLiteD1(join(temp, 'owner.sqlite'));
const partnerDB = new SQLiteD1(join(temp, 'partner.sqlite'));
const env = {
  DB: ownerDB, PARTNER_DB: partnerDB,
  OWNER_EMAIL: 'owner@example.test', PARTNER_EMAIL: 'partner@example.test',
  OIDC_ISSUER: 'https://issuer.example.test', OIDC_CLIENT_ID: 'client', OIDC_CLIENT_SECRET: 'secret',
  SESSION_SECRET: 'test-secret-not-used-outside-this-test',
  ALLOWED_EMAILS: 'owner@example.test,partner@example.test,unknown@example.test',
  ALERT_EMAIL: 'owner-notifications@example.test', RESEND_API_KEY: 'example',
};

async function cookie(email) {
  const base64url = bytes => Buffer.from(bytes).toString('base64url');
  const body = base64url(JSON.stringify({ email, exp: Date.now() + 60_000 }));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return `__Host-budget_session=${body}.${base64url(sig)}`;
}

async function request(email, path, { method = 'GET', body, extraEnv = {}, token } = {}) {
  const headers = new Headers();
  if (email) headers.set('Cookie', await cookie(email));
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body) headers.set('Content-Type', 'application/json');
  const response = await worker.fetch(new Request(`https://budget.example.test${path}`, {
    method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
  }), { ...env, ...extraEnv }, { waitUntil() {} });
  return { status: response.status, body: await response.json() };
}

test('separate users cannot read or change each other’s accounts and transactions', async () => {
  await Promise.all([ensureSchema(ownerDB), ensureSchema(partnerDB)]);
  for (const [db, who] of [[ownerDB, 'owner'], [partnerDB, 'partner']]) {
    await db.batch([
      db.prepare('INSERT INTO items (item_id, access_token, institution) VALUES (?, ?, ?)').bind(`${who}-item`, `${who}-token`, `${who} bank`),
      db.prepare('INSERT INTO accounts (account_id, item_id, name, type) VALUES (?, ?, ?, ?)').bind(`${who}-account`, `${who}-item`, `${who} checking`, 'depository'),
      db.prepare('INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(`${who}-tx`, `${who}-account`, `${who}-item`, '2026-12-01', `${who} purchase`, 'Common merchant', 20, 'Groceries'),
    ]);
  }
  const owner = await request('owner@example.test', '/api/accounts');
  const partner = await request('partner@example.test', '/api/accounts');
  assert.equal(owner.status, 200);
  assert.equal(partner.status, 200);
  assert.deepEqual(owner.body.items.map(item => item.item_id), ['owner-item']);
  assert.deepEqual(partner.body.items.map(item => item.item_id), ['partner-item']);
  const activity = await request('partner@example.test', '/api/transactions');
  assert.equal(activity.status, 200);
  assert.deepEqual(activity.body.rows.map(row => row.id), ['partner-tx']);
  const attempt = await request('partner@example.test', '/api/transactions/owner-tx', { method: 'PATCH', body: { note: 'intrusion' } });
  assert.equal(attempt.status, 404);
  assert.equal((await ownerDB.prepare('SELECT note FROM transactions WHERE id = ?').bind('owner-tx').first()).note, null);
  await request('partner@example.test', '/api/accounts/owner-account', { method: 'PATCH', body: { hidden: true } });
  assert.equal((await ownerDB.prepare('SELECT hidden FROM accounts WHERE account_id = ?').bind('owner-account').first()).hidden, 0);
});

test('identity and missing database configuration fail closed', async () => {
  assert.notEqual((await request('unknown@example.test', '/api/accounts')).status, 200);
  assert.notEqual((await request(null, '/api/accounts')).status, 200);
  assert.notEqual((await request('partner@example.test', '/api/accounts', { extraEnv: { PARTNER_DB: undefined } })).status, 200);
  assert.equal((await request('partner@example.test', '/api/accounts', { extraEnv: { ALLOWED_EMAILS: 'owner@example.test' } })).status, 200);
});

test('household invitations are visible and accepted only by their intended signed-in user', async () => {
  const created = await request('owner@example.test', '/api/household', { method: 'POST', body: { name: 'Home' } });
  assert.equal(created.status, 200);
  const invite = await request('owner@example.test', '/api/household/invitations', { method: 'POST', body: { email: 'partner@example.test' } });
  assert.equal(invite.status, 200);
  assert.equal((await request('partner@example.test', '/api/household')).body.invitations[0].id, invite.body.id);
  assert.notEqual((await request('owner@example.test', `/api/household/invitations/${invite.body.id}/accept`, { method: 'POST' })).status, 200);
  assert.equal((await request('partner@example.test', `/api/household/invitations/${invite.body.id}/accept`, { method: 'POST' })).status, 200);
  assert.equal((await request('owner@example.test', '/api/household')).body.members.length, 2);
  assert.notEqual((await request('partner@example.test', `/api/household/invitations/${invite.body.id}/accept`, { method: 'POST' })).status, 200);
  assert.notEqual((await request('unknown@example.test', '/api/household')).status, 200);
  const secret = 'a'.repeat(32);
  assert.notEqual((await request(null, '/api/household', { token: secret, extraEnv: { AGENT_TOKEN: secret } })).status, 200);
});

test('partner email configuration never falls back to the owner notification address', async () => {
  const owner = await request('owner@example.test', '/api/settings');
  const partner = await request('partner@example.test', '/api/settings');
  assert.equal(owner.body.email.to, 'owner-notifications@example.test');
  assert.equal(partner.body.email.to, null);
});

test('merchant-wide changes and budgets stay in the current person’s database', async () => {
  const changed = await request('partner@example.test', '/api/transactions/partner-tx', {
    method: 'PATCH', body: { category: 'Shopping', applyToMerchant: true },
  });
  assert.equal(changed.status, 200);
  assert.equal((await ownerDB.prepare('SELECT category FROM transactions WHERE id = ?').bind('owner-tx').first()).category, 'Groceries');
  assert.equal((await partnerDB.prepare('SELECT category FROM transactions WHERE id = ?').bind('partner-tx').first()).category, 'Shopping');
  assert.equal((await ownerDB.prepare('SELECT COUNT(*) AS n FROM rules').first()).n, 0);
  await request('partner@example.test', '/api/budgets', { method: 'PUT', body: { 'bucket:Living': 123 } });
  const owner = await request('owner@example.test', '/api/budgets');
  const partner = await request('partner@example.test', '/api/budgets');
  assert.equal(partner.body.budgets['bucket:Living'], 123);
  assert.notEqual(owner.body.budgets['bucket:Living'], 123);
});

test('scheduled work and duplicate physical database bindings fail closed', async () => {
  let job;
  await worker.scheduled({ cron: '0 * * * *', scheduledTime: Date.now() }, { ...env, PARTNER_DB: undefined }, {
    waitUntil(promise) { job = promise; },
  });
  await assert.rejects(job, /configuration/i);
  // Distinct binding objects can still point at the same physical database.
  const alias = new SQLiteD1(ownerDB.path);
  assert.notEqual((await request('partner@example.test', '/api/accounts', { extraEnv: { PARTNER_DB: alias } })).status, 200);
});

test('scheduled work visits both personal databases', async () => {
  await ownerDB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pushNightly', '0')").run();
  await partnerDB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pushNightly', '0')").run();
  const queries = [[], []];
  const track = (db, seen) => ({
    prepare(sql) { seen.push(sql); return db.prepare(sql); },
    batch(statements) { return db.batch(statements); },
  });
  let job;
  await worker.scheduled({ cron: '0 * * * *', scheduledTime: Date.UTC(2026, 11, 19, 1) }, {
    ...env, DB: track(ownerDB, queries[0]), PARTNER_DB: track(partnerDB, queries[1]),
  }, { waitUntil(promise) { job = promise; } });
  await job;
  for (const seen of queries) assert.ok(seen.some(sql => /FROM settings/i.test(sql)));
});


test('two signed-in household members share only selected purchases and see their own budget shares', async () => {
  // The two independent banks and all purchases here are synthetic. Neither
  // person's private transaction is copied into the other's database.
  const ownerEmail = 'owner@example.test', partnerEmail = 'partner@example.test';
  await ownerDB.batch([
    ownerDB.prepare('INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('owner-shared', 'owner-account', 'owner-item', '2025-06-10', 'Private merchant detail', 'Private merchant', 120, 'Groceries', 'private owner note'),
    ownerDB.prepare('INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('owner-private', 'owner-account', 'owner-item', '2025-06-11', 'Private purchase', 'Private store', 30, 'Shopping'),
  ]);
  await partnerDB.prepare('INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind('partner-private', 'partner-account', 'partner-item', '2025-06-12', 'Partner private purchase', 'Partner store', 10, 'Shopping').run();
  const payload = { sourceTransactionId: 'owner-shared', description: 'Family groceries', shares: [
    { email: ownerEmail, amountCents: 6000 }, { email: partnerEmail, amountCents: 6000 },
  ] };
  const stolen = await request(partnerEmail, '/api/household/expenses', {method: 'POST', body: payload});
  assert.notEqual(stolen.status, 200, 'a partner cannot share a transaction from another database');
  const created = await request(ownerEmail, '/api/household/expenses', {method: 'POST', body: payload});
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.notEqual((await request(ownerEmail, '/api/household/expenses', {method: 'POST', body: payload})).status, 200);
  const partnerView = await request(partnerEmail, '/api/household');
  assert.equal(partnerView.status, 200);
  assert.equal(partnerView.body.expenses.length, 1);
  assert.equal(partnerView.body.expenses[0].description, 'Family groceries');
  assert.equal(partnerView.body.expenses[0].sourceTransactionId, null);
  assert.doesNotMatch(JSON.stringify(partnerView.body), /owner-shared|Private merchant|private owner note|owner-private/);
  const partnerTransactions = await request(partnerEmail, '/api/transactions');
  assert.doesNotMatch(JSON.stringify(partnerTransactions.body), /owner-shared|Private merchant|private owner note|owner-private/);
  const ownerOverview = await request(ownerEmail, '/api/overview?month=2025-06');
  const partnerOverview = await request(partnerEmail, '/api/overview?month=2025-06');
  assert.equal(ownerOverview.status, 200, JSON.stringify(ownerOverview.body));
  assert.equal(partnerOverview.status, 200, JSON.stringify(partnerOverview.body));
  assert.equal(ownerOverview.body.spent, 90);
  assert.equal(partnerOverview.body.spent, 70);
  assert.equal(ownerOverview.body.categories.find(row => row.category === 'Groceries').spent, 60);
  assert.equal(partnerOverview.body.categories.find(row => row.category === 'Groceries').spent, 60);
  for (const [who, expected] of [[ownerEmail, 90], [partnerEmail, 70]]) {
    const months = await request(who, '/api/months');
    assert.equal(months.status, 200, JSON.stringify(months.body));
    assert.equal(months.body.months.find(row => row.month === '2025-06').spent, expected);
  }
  assert.notEqual((await request(partnerEmail, `/api/household/expenses/${created.body.id}`, {method:'DELETE'})).status, 200);
  assert.equal((await request(ownerEmail, `/api/household/expenses/${created.body.id}`, {method:'DELETE'})).status, 200);
  assert.equal((await request(ownerEmail, '/api/overview?month=2025-06')).body.spent, 150);
  assert.equal((await request(partnerEmail, '/api/overview?month=2025-06')).body.spent, 10);
});

test('partner can share their own odd-cent purchase without exposing their bank record', async () => {
  const ownerEmail = 'owner@example.test', partnerEmail = 'partner@example.test';
  await partnerDB.prepare('INSERT INTO transactions (id, account_id, item_id, date, name, merchant, amount, category, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind('partner-shared', 'partner-account', 'partner-item', '2025-06-13', 'Sensitive bank description', 'Sensitive bank merchant', 70.01, 'Groceries', 'Partner secret').run();
  const body = { sourceTransactionId: 'partner-shared', description: 'Household supplies', shares: [
    {email: ownerEmail, amountCents: 3500}, {email: partnerEmail, amountCents: 3501},
  ] };
  const bad = {...body, shares: [{email: ownerEmail, amountCents: 3500}, {email: partnerEmail, amountCents: 3500}]};
  assert.equal((await request(partnerEmail, '/api/household/expenses', {method:'POST', body:bad})).status, 400);
  const created = await request(partnerEmail, '/api/household/expenses', {method:'POST', body});
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const view = await request(ownerEmail, '/api/household');
  assert.equal(view.body.expenses[0].sourceTransactionId, null);
  assert.doesNotMatch(JSON.stringify(view.body), /partner-shared|Sensitive bank|Partner secret|partner-private/);
  assert.equal((await request(ownerEmail, '/api/overview?month=2025-06')).body.spent, 185);
  assert.equal((await request(partnerEmail, '/api/overview?month=2025-06')).body.spent, 45.01);
  assert.equal((await request(partnerEmail, `/api/household/expenses/${created.body.id}`, {method:'DELETE'})).status, 200);
});
