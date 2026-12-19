import { all, first, getSettings, localDate, monthOf, nowIso, budgetsFor, NOT_REFUNDED, NOT_EXCLUDED } from './db.js';
import { overview, spendByCategory, recurring, budgetModel } from './insights.js';
import { cleanName, wireName } from './names.js';
import { NON_SPEND_SQL } from './categories.js';
import { pushDevices, sendPush } from './push.js';

const money = (n) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function sendEmail(env, subject, html) {
  if (!env.RESEND_API_KEY || !env.ALERT_EMAIL) {
    console.log(`[email skipped: RESEND_API_KEY/ALERT_EMAIL not set] ${subject}`);
    return { skipped: true };
  }
  // The app icon goes in as an inline image (cid:), so it shows without "load images" prompts
  const logo = await logoAttachment(env);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM || 'Budget <onboarding@resend.dev>',
      to: [env.ALERT_EMAIL],
      subject,
      html: wrap(subject, html, Boolean(logo)),
      ...(logo ? { attachments: [logo] } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// The app icon from the site's own files, base64 for the email (null if it can't be read)
async function logoAttachment(env) {
  try {
    const r = await env.ASSETS.fetch(new Request('https://assets.local/icons/icon-192.png'));
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { filename: 'budget.png', content: btoa(bin), content_id: 'budget-logo' };
  } catch { return null; }
}

function wrap(title, body, withLogo = false) {
  const brand = `<table role="presentation" style="border-collapse:collapse;margin:0 0 16px"><tr>
      ${withLogo ? '<td style="padding:0 10px 0 0;vertical-align:middle"><img src="cid:budget-logo" width="32" height="32" alt="" style="display:block;border-radius:8px"></td>' : ''}
      <td style="vertical-align:middle;font-size:16px;font-weight:600;color:#2f5bd3">Budget</td></tr></table>`;
  return `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:560px;margin:auto;color:#1b1b18">
    ${brand}
    <h2 style="font-size:18px;margin:0 0 12px">${esc(title)}</h2>${body}
    <p style="color:#8a8a80;font-size:12px;margin-top:24px">Sent by your Budget app.</p></div>`;
}

const row = (l, r, color = '#1b1b18') =>
  `<tr><td style="padding:6px 0;border-bottom:1px solid #eee">${l}</td><td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right;color:${color};white-space:nowrap">${r}</td></tr>`;
const table = (rows) => `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.join('')}</table>`;

async function alreadySent(db, key, withinDays = null) {
  const r = await first(db, 'SELECT sent_at FROM alerts_sent WHERE key=?', key);
  if (!r) return false;
  if (withinDays == null) return true;
  return Date.now() - Date.parse(r.sent_at) < withinDays * 864e5;
}
const markSent = (db, key) => db.prepare('INSERT OR REPLACE INTO alerts_sent (key, sent_at) VALUES (?, ?)').bind(key, nowIso());

/** After each sync: budget thresholds and large charges, combined into one email. */
export async function checkAlerts(env, added) {
  const db = env.DB;
  const s = await getSettings(db);
  const sections = [];
  const marks = [];
  // budget and large-charge alerts can go to email, to your phone, or both; each is marked sent once
  const devices = s.pushLarge === '1' || s.pushBudget === '1' ? await pushDevices(db) : [];
  const pushes = [];
  const emailBudget = s.budgetAlerts === '1';
  const emailLarge = s.largeTxAlerts === '1';
  const pushBudget = s.pushBudget === '1' && devices.length > 0;
  const pushLarge = s.pushLarge === '1' && devices.length > 0;

  if (emailBudget || pushBudget) {
    const month = monthOf(localDate(env));
    // the budgets in effect this month (a month can have its own)
    const budgets = Object.entries((await budgetsFor(db, month)).limits).filter(([k]) => k.startsWith('bucket:')).map(([category, monthly_limit]) => ({ category, monthly_limit }));
    const byCat = await spendByCategory(db, `${month}-01`, `${month}-31`, env);
    // spent per budget key: 'bucket:Bills', 'bucket:Living'
    const spent = {};
    for (const b of budgetModel(byCat).buckets) spent[`bucket:${b.key}`] = b.spent;
    const label = (k) => `${k.replace(/^bucket:/, '')} budget`;
    const lines = [];
    for (const b of budgets) {
      const used = spent[b.category] || 0;
      const pct = used / b.monthly_limit;
      for (const th of [1, 0.8]) {
        if (pct < th) continue;
        const key = `budget:${b.category}:${month}:${th}`;
        if (!(await alreadySent(db, key))) {
          if (emailBudget) lines.push(row(`${esc(label(b.category))} ${th === 1 ? '<b>over budget</b>' : 'at 80%'}`,
            `${money(used)} of ${money(b.monthly_limit)}`, th === 1 ? '#b3261e' : '#9a6700'));
          if (pushBudget) pushes.push({ title: `${label(b.category)} ${th === 1 ? 'is over budget' : 'is at 80%'}`, body: `${money(used)} of ${money(b.monthly_limit)} spent this month`, url: '/budgets', tag: `budget-${b.category.replace(/^bucket:/, '')}` });
          marks.push(markSent(db, key));
          if (th === 1) marks.push(markSent(db, `budget:${b.category}:${month}:0.8`));
        }
        break; // only the highest threshold reached
      }
    }
    if (lines.length) sections.push(`<h3 style="font-size:15px">Budgets</h3>${table(lines)}`);
  }

  if ((emailLarge || pushLarge) && added.length) {
    const threshold = Number(s.largeTxThreshold) || 200;
    const recent = new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10);
    const lines = [];
    for (const t of added) {
      if (t.amount < threshold || t.date < recent) continue;
      if (t.pending_transaction_id && (await alreadySent(db, `large:${t.pending_transaction_id}`))) continue;
      const key = `large:${t.transaction_id}`;
      if (await alreadySent(db, key)) continue;
      // on a label kept out of budgets (a trip you're not counting): no alert
      if (await first(db, `SELECT 1 FROM transactions t WHERE t.id = ? AND NOT ${NOT_EXCLUDED}`, t.transaction_id)) continue;
      const acct = await first(db, 'SELECT name, mask FROM accounts WHERE account_id=?', t.account_id);
      const who = wireName(t.name) || t.merchant_name || cleanName(t.name);
      if (emailLarge) lines.push(row(`${esc(who)}<br><span style="color:#8a8a80;font-size:12px">${esc(t.date)} · ${esc(acct?.name)} ····${esc(acct?.mask)}${t.pending ? ' · pending' : ''}</span>`, money(t.amount)));
      if (pushLarge) pushes.push({ title: `Large charge: ${money(t.amount)}`, body: `${who} · ${acct?.name || 'card'}${acct?.mask ? ` ····${acct.mask}` : ''}${t.pending ? ' · pending' : ''}`, url: `/activity?from=${t.date}`, tag: `large-${t.transaction_id.slice(0, 20)}`, urgency: 'high' });
      marks.push(markSent(db, key));
    }
    if (lines.length) sections.push(`<h3 style="font-size:15px">Large charges (over ${money(threshold)})</h3>${table(lines)}`);
  }

  // Card payments due within 3 days (from Plaid Liabilities), unless already paid since the statement
  if (s.dueAlerts === '1') {
    const today = localDate(env);
    const soon = new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10);
    const due = await all(db,
      `SELECT l.*, a.name, a.mask FROM card_liabilities l JOIN accounts a ON a.account_id = l.account_id
       WHERE a.hidden = 0 AND l.due_date BETWEEN ? AND ? AND COALESCE(l.statement_balance, 0) > 0
         AND (l.last_payment_date IS NULL OR l.statement_date IS NULL OR l.last_payment_date < l.statement_date)`, today, soon);
    const lines = [];
    for (const l of due) {
      const key = `due:${l.account_id}:${l.due_date}`;
      if (await alreadySent(db, key)) continue;
      lines.push(row(`${esc(l.name)} ····${esc(l.mask)}<br><span style="color:#8a8a80;font-size:12px">due ${esc(l.due_date)}${l.minimum_payment ? ` · minimum ${money(l.minimum_payment)}` : ''}</span>`,
        money(l.statement_balance), l.due_date === today ? '#b3261e' : '#1b1b18'));
      marks.push(markSent(db, key));
    }
    if (lines.length) sections.push(`<h3 style="font-size:15px">Card payments due</h3>${table(lines)}`);
  }

  if (!sections.length && !pushes.length) {
    if (marks.length) await db.batch(marks);
    return { sent: false };
  }
  if (sections.length) await sendEmail(env, 'Spending alert', sections.join(''));
  for (const p of pushes) await sendPush(env, p, devices).catch((e) => console.error('push', e));
  if (marks.length) await db.batch(marks);
  return { sent: true };
}

/** Daily digest (yesterday) or weekly summary (last 7 days) */
export async function sendSummary(env, kind) {
  const db = env.DB;
  const today = localDate(env);
  const days = kind === 'weekly' ? 7 : 1;
  const end = localDate(env, new Date(Date.now() - 864e5));
  const start = localDate(env, new Date(Date.now() - days * 864e5));
  const key = `${kind}:${today}`;
  if (await alreadySent(db, key)) return { sent: false };

  const ov = await overview(env, monthOf(today));
  const period = await spendByCategory(db, start, end, env);
  const periodTotal = period.reduce((s, r) => s + r.spent, 0);
  const txs = await all(db,
    `SELECT t.merchant, t.amount, t.date FROM transactions t JOIN accounts a ON a.account_id=t.account_id
     WHERE a.hidden=0 AND a.type IN ('credit','depository') AND t.category NOT IN (${NON_SPEND_SQL}) AND ${NOT_REFUNDED} AND ${NOT_EXCLUDED}
       AND t.date >= ? AND t.date <= ? ORDER BY t.amount DESC LIMIT 5`, start, end);

  let html = `<p style="font-size:15px">You spent <b>${money(periodTotal)}</b> ${kind === 'weekly' ? `in the last 7 days (${start} to ${end})` : `yesterday (${end})`}.</p>`;
  if (txs.length) html += `<h3 style="font-size:15px">Biggest charges</h3>${table(txs.map((t) => row(`${esc(t.merchant)} <span style="color:#8a8a80;font-size:12px">${esc(t.date)}</span>`, money(t.amount))))}`;

  const budgetRows = [...ov.buckets, ...ov.groups].filter((g) => g.limit).map((g) => {
    const pct = g.spent / g.limit;
    const name = ov.buckets.includes(g) ? `<b>${esc(g.key)} budget</b>` : `&nbsp;&nbsp;${esc(g.key)}`;
    return row(name, `${money(g.spent)} / ${money(g.limit)}`, pct >= 1 ? '#b3261e' : pct >= 0.8 ? '#9a6700' : '#2f5bd3');
  });
  html += `<h3 style="font-size:15px">This month so far: ${money(ov.spent)}${ov.totalBudget ? ` of ${money(ov.totalBudget)}` : ''}</h3>`;
  if (budgetRows.length) html += table(budgetRows);

  if (kind === 'weekly') {
    const rec = await recurring(env);
    const soon = rec.items.filter((r) => r.nextDate >= today && r.nextDate <= localDate(env, new Date(Date.now() + 7 * 864e5)));
    if (soon.length) html += `<h3 style="font-size:15px">Coming up this week</h3>${table(soon.map((r) => row(`${esc(r.merchant)} <span style="color:#8a8a80;font-size:12px">~${esc(r.nextDate)}</span>`, money(r.amount))))}`;
    html += `<p style="font-size:14px">Net worth: <b>${money(ov.netWorth.total)}</b></p>`;
  }

  await sendEmail(env, kind === 'weekly' ? `Weekly spending: ${money(periodTotal)}` : `Yesterday: ${money(periodTotal)}`, html);
  await markSent(db, key).run();
  return { sent: true };
}

export function isMondayLocal(env) {
  return new Intl.DateTimeFormat('en-US', { timeZone: env.TIMEZONE || 'America/New_York', weekday: 'short' }).format(new Date()) === 'Mon';
}
