import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { createHousehold, inviteMember, acceptInvitation, householdView, createExpense, deleteExpense, personalShares } from '../src/household.js';
globalThis.crypto ||= webcrypto;
const dir = mkdtempSync(join(tmpdir(), 'household-test-'));
const path = join(dir, 'db.sqlite');
function execute(stmts) {
  const result = spawnSync('python3', ['tests/household-sqlite.py', path], {input: JSON.stringify(stmts), encoding: 'utf8'});
  const output = JSON.parse(result.stdout);
  if (result.status !== 0) throw new Error(output.error);
  return output;
}
class Statement {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...args) { this.args = args; return this; }
  async run() { return execute([this])[0]; }
  async all() { return execute([this])[0]; }
  async first() { return execute([this])[0].results[0] ?? null; }
}
const db = { prepare: sql => new Statement(sql), batch: async stmts => execute(stmts) };
const alice = 'alice@example.com', bob = 'bob@example.com', mallory = 'mallory@example.com';
try {
  await createHousehold(db, alice, {name:'Our household'});
  const invite = await inviteMember(db, alice, {email:bob});
  assert.equal((await householdView(db, bob)).invitations[0].id, invite.id);
  assert.equal((await householdView(db, mallory)).invitations.length, 0);
  await assert.rejects(acceptInvitation(db, mallory, invite.id), e => e.status === 404);
  await acceptInvitation(db, bob, invite.id);
  await assert.rejects(acceptInvitation(db, bob, invite.id), e => e.status === 409);
  await assert.rejects(inviteMember(db, alice, {email:mallory}), e => e.status === 409);
  const expense = {description:'Groceries', date:'2026-12-19', category:'Groceries', amountCents:101,
    shares:[{email:alice,amountCents:51},{email:bob,amountCents:50}], sourceTransactionId:'private-bank-id'};
  await assert.rejects(createExpense(db, alice, {...expense, shares:[{email:alice,amountCents:100}]}), e => e.status === 400);
  await assert.rejects(createExpense(db, alice, {...expense, shares:[{email:mallory,amountCents:101}]}), e => e.status === 400);
  const {id} = await createExpense(db, alice, expense);
  await assert.rejects(createExpense(db, alice, expense), e => e.status === 409);
  const a = await householdView(db, alice), b = await householdView(db, bob), m = await householdView(db, mallory);
  assert.equal(a.expenses[0].sourceTransactionId, 'private-bank-id');
  assert.equal(b.expenses[0].sourceTransactionId, null);
  assert.equal(m.expenses.length, 0);
  assert.equal((await personalShares(db, bob))[0].shareCents, 50);
  assert.equal((await personalShares(db, bob))[0].sourceTransactionId, null);
  await assert.rejects(deleteExpense(db, bob, id), e => e.status === 404);
  await assert.rejects(deleteExpense(db, mallory, id), e => e.status === 403);
  await deleteExpense(db, alice, id);
  assert.equal((await householdView(db, bob)).expenses.length, 0);
  console.log('Household invitation, privacy, split, and authorization tests passed');
} finally { rmSync(dir, {recursive:true, force:true}); }
