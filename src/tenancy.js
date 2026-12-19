// Each person has an independent D1 database. The original DB is never assigned
// to a second identity implicitly: an operator must identify its owner.
const email = (value) => String(value || '').trim().toLowerCase();

export function personalEnvironments(env) {
  const owner = email(env.OWNER_EMAIL);
  const partner = email(env.PARTNER_EMAIL);
  if (partner && (!owner || partner === owner || !env.PARTNER_DB || env.PARTNER_DB === env.DB)) {
    throw new Error('Invalid personal database configuration');
  }
  const common = { ...env, ORIGINAL_OWNER_DB: env.ORIGINAL_OWNER_DB || env.DB, HOUSEHOLD_DB: env.HOUSEHOLD_DB || env.DB };
  const people = [{ ...common, USER_EMAIL: owner || null }];
  if (partner) people.push({ ...common, DB: env.PARTNER_DB, USER_EMAIL: partner, ALERT_EMAIL: env.PARTNER_ALERT_EMAIL || '' });
  return people;
}

// The sentinel catches different bindings accidentally pointing to the same
// physical database, and prevents silently reassigning existing personal data.
export async function assertDatabaseOwner(env) {
  if (!env.USER_EMAIL) return; // legacy single-user password installation
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS personal_database_owner (id INTEGER PRIMARY KEY CHECK (id = 1), email TEXT NOT NULL)').run();
  await env.DB.prepare('INSERT OR IGNORE INTO personal_database_owner (id, email) VALUES (1, ?)').bind(env.USER_EMAIL).run();
  const owner = await env.DB.prepare('SELECT email FROM personal_database_owner WHERE id = 1').first();
  if (!owner || owner.email !== env.USER_EMAIL) throw new Error('Personal database belongs to a different account');
}

export function personalEnvironment(env, identity, legacyOwner = false) {
  const people = personalEnvironments(env);
  if (legacyOwner) return people[0];
  const who = email(identity);
  return who ? people.find((person) => person.USER_EMAIL === who) || null : null;
}
