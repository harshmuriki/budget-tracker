import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { createHousehold, inviteMember, acceptInvitation, createSettlement, deleteSettlement } from '../src/household.js';
import { shareTransaction, householdBudgetAdjustments, householdViewForEnv } from '../src/household-budget.js';
import { spendByCategory, monthlyTotals } from '../src/insights.js';
globalThis.crypto ||= webcrypto;
const dir = mkdtempSync(join(tmpdir(), 'household-budget-'));
function database(name) {
  const path = join(dir, `${name}.sqlite`);
  function execute(stmts) {
    const r = spawnSync('python3', ['tests/household-sqlite.py', path], {input: JSON.stringify(stmts), encoding:'utf8'});
    const result = JSON.parse(r.stdout); if (r.status !== 0) throw new Error(result.error); return result;
  }
  class Statement {
    constructor(sql) { this.sql=sql; this.args=[]; }
    bind(...args) { this.args=args; return this; }
    async run() { return execute([this])[0]; }
    async all() { return execute([this])[0]; }
    async first() { return execute([this])[0].results[0] ?? null; }
  }
  return {prepare:sql => new Statement(sql),batch:async stmts => execute(stmts)};
}
const alice = 'alice@example.com', bob = 'bob@example.com';
const owner = database('owner'), partner = database('partner'), shared = database('shared');
const base = {DB:owner, ORIGINAL_OWNER_DB:owner, PARTNER_DB:partner, HOUSEHOLD_DB:shared, OWNER_EMAIL:alice, PARTNER_EMAIL:bob};
const a = {...base, USER_EMAIL:alice}, b = {...base, DB:partner, USER_EMAIL:bob};
try {
  for (const db of [owner, partner]) await db.batch([
    db.prepare('CREATE TABLE accounts(account_id TEXT PRIMARY KEY, hidden INTEGER, type TEXT)'),
    db.prepare('CREATE TABLE labels(id INTEGER PRIMARY KEY, exclude INTEGER)'),
    db.prepare(`CREATE TABLE transactions(id TEXT PRIMARY KEY,account_id TEXT,amount REAL,category TEXT,date TEXT,budget_date TEXT,
      pending INTEGER,split_of TEXT,is_split INTEGER,payback_of TEXT,paid_for TEXT,shared_entry TEXT,refund_of TEXT,label_id INTEGER)`),
    db.prepare("INSERT INTO accounts VALUES ('a',0,'credit')"),
  ]);
  await owner.prepare("INSERT INTO transactions(id,account_id,amount,category,date) VALUES ('tx','a',1.01,'Groceries','2026-12-19')").run();
  await createHousehold(shared, alice, {name:'Home'});
  const invitation = await inviteMember(shared, alice, {email:bob});
  await acceptInvitation(shared, bob, invitation.id);
  const body = {sourceTransactionId:'tx', description:'Groceries', shares:[{email:alice,amountCents:51},{email:bob,amountCents:50}]};
  await assert.rejects(shareTransaction(b, body), e => e.status === 400); // another person's transaction
  await shareTransaction(a, body);
  const adjustments = env => householdBudgetAdjustments(env,'2026-12-01','2026-12-31');
  assert.deepEqual(await adjustments(a), [{date:'2026-12-19',category:'Groceries',amountCents:-50}]);
  assert.deepEqual(await adjustments(b), [{date:'2026-12-19',category:'Groceries',amountCents:50}]);
  assert.equal((await householdViewForEnv(a)).balanceCents, 50);
  const otherView = await householdViewForEnv(b);
  assert.equal(otherView.balanceCents, -50);
  assert.equal(otherView.expenses[0].sourceTransactionId, null);
  assert.equal(otherView.expenses[0].active, true);
  await assert.rejects(createSettlement(shared, bob, {recipient:bob, amountCents:30, date:'2026-12-19'}), e => e.status === 400);
  const settlement = await createSettlement(shared, bob, {recipient:alice, amountCents:30, date:'2026-12-19'});
  assert.equal((await householdViewForEnv(a)).balanceCents, 20);
  assert.equal((await householdViewForEnv(b)).balanceCents, -20);
  await assert.rejects(deleteSettlement(shared, alice, settlement.id), e => e.status === 404);
  await deleteSettlement(shared, bob, settlement.id);
  assert.equal((await spendByCategory(owner, '2026-12-01', '2026-12-31', a)).find(r => r.category === 'Groceries').spent, 0.51);
  assert.equal((await spendByCategory(partner, '2026-12-01', '2026-12-31', b)).find(r => r.category === 'Groceries').spent, 0.50);
  assert.equal((await monthlyTotals(a)).months.find(r => r.month === '2026-12').spent, 0.51);
  assert.equal((await monthlyTotals(b)).months.find(r => r.month === '2026-12').spent, 0.50);
  await owner.prepare("UPDATE accounts SET hidden=1 WHERE account_id='a'").run();
  assert.deepEqual(await adjustments(a), []); assert.deepEqual(await adjustments(b), []);
  assert.equal((await householdViewForEnv(b)).expenses[0].active, false);
  assert.equal((await householdViewForEnv(b)).balanceCents, 0);
  await owner.prepare("UPDATE accounts SET hidden=0 WHERE account_id='a'").run();
  await owner.prepare("UPDATE transactions SET amount=1.02 WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET amount=1.01,is_split=1 WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET is_split=0,category='Dining' WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET category='Groceries',budget_date='2027-01-01' WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET budget_date=NULL,pending=1 WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET pending=0 WHERE id='tx'").run();
  await owner.prepare("INSERT INTO transactions(id,account_id,amount,category,date,refund_of) VALUES ('refund','a',-1.01,'Groceries','2026-12-20','tx')").run();
  assert.deepEqual(await adjustments(a), []); assert.deepEqual(await adjustments(b), []);
  await owner.prepare("DELETE FROM transactions WHERE id='refund'").run();
  await owner.prepare("INSERT INTO labels VALUES (1,1)").run();
  await owner.prepare("UPDATE transactions SET label_id=1 WHERE id='tx'").run();
  assert.deepEqual(await adjustments(b), []);
  await owner.prepare("UPDATE transactions SET label_id=NULL WHERE id='tx'").run();
  assert.equal((await adjustments(b))[0].amountCents, 50);
  const unavailable = {...b, OWNER_EMAIL:'other@example.com'};
  await assert.rejects(adjustments(unavailable), e => e.status === 503);
  const broken = {...b, ORIGINAL_OWNER_DB: {...owner, prepare() { throw new Error('database unavailable'); }}};
  await assert.rejects(adjustments(broken), /database unavailable/);
  await owner.prepare("DELETE FROM transactions WHERE id='tx'").run();
  assert.deepEqual(await adjustments(a), []); assert.deepEqual(await adjustments(b), []);
  console.log('Household budget reconciliation and failure tests passed');
} finally { rmSync(dir,{recursive:true,force:true}); }
