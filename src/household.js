// Household data lives in a separate D1 binding. Callers must pass the verified
// email from authentication, never an email supplied in the request body.
const schema = [
  `CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS household_members (household_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE, joined_at TEXT NOT NULL, PRIMARY KEY (household_id,email))`,
  `CREATE TABLE IF NOT EXISTS household_invitations (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, email TEXT NOT NULL, invited_by TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS household_pending_invite ON household_invitations(household_id,email) WHERE status='pending'`,
  `CREATE TABLE IF NOT EXISTS household_expenses (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, payer TEXT NOT NULL, description TEXT NOT NULL, date TEXT NOT NULL, category TEXT NOT NULL, amount_cents INTEGER NOT NULL, source_transaction_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS household_source ON household_expenses(payer,source_transaction_id) WHERE source_transaction_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS household_shares (expense_id TEXT NOT NULL, email TEXT NOT NULL, amount_cents INTEGER NOT NULL, PRIMARY KEY(expense_id,email))`,
  `CREATE TABLE IF NOT EXISTS household_settlements (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, payer TEXT NOT NULL, recipient TEXT NOT NULL, amount_cents INTEGER NOT NULL, date TEXT NOT NULL, created_at TEXT NOT NULL)`,
];
export async function ensureHouseholdSchema(db) {
  if (!db) throw Object.assign(new Error('Household storage is not configured'), { status: 503 });
  await db.batch(schema.map(sql => db.prepare(sql)));
}
const error = (status, message) => Object.assign(new Error(message), { status });
const bad = message => error(400, message);
const notFound = () => error(404, 'Not found');
const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
const emailOf = value => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address');
  return email;
};
const clean = (value, max, label) => {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!text || text.length > max) throw bad(`${label} must be 1–${max} characters`);
  return text;
};
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const cents = (value, allowZero = false) => {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > 100000000) throw bad('Enter a valid amount in cents');
  return value;
};
const membership = (db, email) => first(db, 'SELECT household_id FROM household_members WHERE email = ?', email);
const requireMember = async (db, email) => (await membership(db, email))?.household_id || (() => { throw error(403, 'Join a household first'); })();

export async function createHousehold(db, actor, body) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor), name = clean(body?.name, 80, 'Household name');
  if (await membership(db, email)) throw error(409, 'You already belong to a household');
  const id = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await db.batch([
      db.prepare('INSERT INTO households (id,name,created_at) VALUES (?,?,?)').bind(id, name, now),
      db.prepare('INSERT INTO household_members (household_id,email,joined_at) VALUES (?,?,?)').bind(id, email, now),
    ]);
  } catch (e) { if (await membership(db, email)) throw error(409, 'You already belong to a household'); throw e; }
  return householdView(db, email);
}

export async function inviteMember(db, actor, body) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor), invitee = emailOf(body?.email), household = await requireMember(db, email);
  if (email === invitee) throw bad('Choose a different email address');
  if (await membership(db, invitee)) throw error(409, 'That person already belongs to a household');
  const members = await all(db, 'SELECT email FROM household_members WHERE household_id = ?', household);
  if (members.length >= 2) throw error(409, 'This household already has two members');
  const id = crypto.randomUUID();
  try { await db.prepare(`INSERT INTO household_invitations (id,household_id,email,invited_by,status,created_at) VALUES (?,?,?,?,'pending',?)`).bind(id, household, invitee, email, new Date().toISOString()).run(); }
  catch (e) { if (await first(db, "SELECT id FROM household_invitations WHERE household_id=? AND email=? AND status='pending'", household, invitee)) throw error(409, 'An invitation is already pending'); throw e; }
  return { id, email: invitee };
}

export async function acceptInvitation(db, actor, id) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor);
  if (await membership(db, email)) throw error(409, 'You already belong to a household');
  const invite = await first(db, "SELECT household_id FROM household_invitations WHERE id=? AND email=? AND status='pending'", id, email);
  if (!invite) throw notFound();
  // The conditional insert and status changes execute in one D1 transaction.
  try {
    const results = await db.batch([
      db.prepare(`INSERT INTO household_members (household_id,email,joined_at)
        SELECT household_id,email,? FROM household_invitations i WHERE i.id=? AND i.email=? AND i.status='pending'
        AND (SELECT COUNT(*) FROM household_members m WHERE m.household_id=i.household_id)<2`).bind(new Date().toISOString(), id, email),
      db.prepare(`UPDATE household_invitations SET status='accepted' WHERE id=? AND email=? AND status='pending'
        AND EXISTS (SELECT 1 FROM household_members WHERE email=? AND household_id=household_invitations.household_id)`).bind(id, email, email),
      db.prepare("UPDATE household_invitations SET status='closed' WHERE email=? AND status='pending' AND EXISTS (SELECT 1 FROM household_members WHERE email=?)").bind(email, email),
    ]);
    if (!results[0].meta.changes) throw error(409, 'This invitation is no longer available');
  } catch (e) { if (e.status) throw e; if (await membership(db, email)) throw error(409, 'You already belong to a household'); throw e; }
  return householdView(db, email);
}

export async function householdView(db, actor) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor);
  const invitations = await all(db, `SELECT i.id, h.name AS householdName, i.invited_by AS invitedBy FROM household_invitations i JOIN households h ON h.id=i.household_id WHERE i.email=? AND i.status='pending'`, email);
  const member = await membership(db, email);
  if (!member) return { household: null, invitations, members: [], expenses: [], settlements: [], pendingInvitations: [] };
  const household = await first(db, 'SELECT id,name FROM households WHERE id=?', member.household_id);
  const members = await all(db, 'SELECT email FROM household_members WHERE household_id=? ORDER BY joined_at,email', household.id);
  const pendingInvitations = await all(db, "SELECT id,email FROM household_invitations WHERE household_id=? AND status='pending'", household.id);
  const expenses = await all(db, `SELECT id,payer,description,date,category,amount_cents AS amountCents,created_at AS createdAt,
    CASE WHEN payer=? THEN source_transaction_id ELSE NULL END AS sourceTransactionId
    FROM household_expenses WHERE household_id=? ORDER BY date DESC,created_at DESC`, email, household.id);
  const shares = await all(db, `SELECT s.expense_id AS expenseId,s.email,s.amount_cents AS amountCents FROM household_shares s JOIN household_expenses e ON e.id=s.expense_id WHERE e.household_id=?`, household.id);
  for (const expense of expenses) expense.shares = shares.filter(s => s.expenseId === expense.id).map(({email, amountCents}) => ({email, amountCents}));
  const settlements = await all(db, `SELECT id,payer,recipient,amount_cents AS amountCents,date,created_at AS createdAt FROM household_settlements WHERE household_id=? ORDER BY date DESC,created_at DESC`, household.id);
  return { household, invitations, members, expenses, settlements, pendingInvitations };
}

// A settlement is a record of a payment made outside the app, not a bank transfer.
export async function createSettlement(db, actor, body) {
  await ensureHouseholdSchema(db);
  const payer = emailOf(actor), household = await requireMember(db, payer);
  const recipient = emailOf(body?.recipient), amount = cents(body?.amountCents);
  if (!isDate(body?.date)) throw bad('Date must be a valid YYYY-MM-DD');
  if (recipient === payer || !await first(db, 'SELECT email FROM household_members WHERE household_id=? AND email=?', household, recipient)) throw bad('Choose another household member');
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO household_settlements (id,household_id,payer,recipient,amount_cents,date,created_at) VALUES (?,?,?,?,?,?,?)').bind(id,household,payer,recipient,amount,body.date,new Date().toISOString()).run();
  return { id };
}

export async function deleteSettlement(db, actor, id) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor), household = await requireMember(db, email);
  const result = await db.prepare('DELETE FROM household_settlements WHERE id=? AND household_id=? AND payer=?').bind(id,household,email).run();
  if (!result.meta.changes) throw notFound();
  return { ok: true };
}

export async function createExpense(db, actor, body) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor), household = await requireMember(db, email);
  const description = clean(body?.description, 100, 'Description'), category = clean(body?.category, 80, 'Category');
  if (!isDate(body?.date)) throw bad('Date must be a valid YYYY-MM-DD');
  const amount = cents(body?.amountCents);
  if (!Array.isArray(body?.shares) || !body.shares.length || body.shares.length > 2) throw bad('Choose shares for household members');
  const shares = body.shares.map(s => ({email: emailOf(s?.email), amountCents: cents(s?.amountCents, true)}));
  if (!shares.some(s => s.email === email)) throw bad('Include your own share, even if it is zero');
  if (new Set(shares.map(s => s.email)).size !== shares.length || shares.reduce((n,s) => n+s.amountCents, 0) !== amount) throw bad('Shares must add up to the total');
  const members = await all(db, 'SELECT email FROM household_members WHERE household_id=?', household);
  if (shares.some(s => !members.some(m => m.email === s.email))) throw bad('Shares must belong to household members');
  const source = body?.sourceTransactionId == null ? null : clean(body.sourceTransactionId, 200, 'Transaction ID');
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare(`INSERT INTO household_expenses (id,household_id,payer,description,date,category,amount_cents,source_transaction_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(id, household, email, description, body.date, category, amount, source, new Date().toISOString()),
      ...shares.map(s => db.prepare('INSERT INTO household_shares (expense_id,email,amount_cents) VALUES (?,?,?)').bind(id,s.email,s.amountCents)),
    ]);
  } catch (e) { if (source && await first(db, 'SELECT id FROM household_expenses WHERE payer=? AND source_transaction_id=?', email, source)) throw error(409, 'This transaction is already shared'); throw e; }
  return { id };
}

export async function deleteExpense(db, actor, id) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor), household = await requireMember(db, email);
  if (!await first(db, 'SELECT id FROM household_expenses WHERE id=? AND household_id=? AND payer=?', id, household, email)) throw notFound();
  await db.batch([
    db.prepare('DELETE FROM household_shares WHERE expense_id=?').bind(id),
    db.prepare('DELETE FROM household_expenses WHERE id=? AND household_id=? AND payer=?').bind(id,household,email),
  ]);
  return { ok: true };
}

// Only this person's allocation, for integration with their private budget.
export async function personalShares(db, actor) {
  await ensureHouseholdSchema(db);
  const email = emailOf(actor);
  return all(db, `SELECT e.id,e.payer,e.date,e.category,e.amount_cents AS amountCents,s.amount_cents AS shareCents,
    CASE WHEN e.payer=? THEN e.source_transaction_id ELSE NULL END AS sourceTransactionId
    FROM household_expenses e JOIN household_shares s ON s.expense_id=e.id
    JOIN household_members m ON m.household_id=e.household_id AND m.email=s.email WHERE s.email=?`, email, email);
}
