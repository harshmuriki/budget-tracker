# Budget

A free personal spending and budgeting app, similar to Rocket Money. It syncs your cards and accounts through Plaid, tracks spending against a monthly Living and Bills budget, finds subscriptions and bills, follows your investments, and emails you alerts and summaries. You open it on your iPhone as a home-screen app, or in any browser.

![Budget's overview: a month of spending against the month before, income against the budgets, bills coming up and net worth](docs/overview.png)

<sub>Screenshot with made-up demo data.</sub>

Everything runs on free tiers:

| Piece | Service | Free tier |
|---|---|---|
| Bank data | Plaid Trial plan | 10 connections |
| App, database, scheduled sync | Cloudflare Workers + D1 | 100k requests/day, 5 GB database |
| Sign-in | Cloudflare Access (Zero Trust Free) | 50 users |
| Email | Resend | 3,000 emails/month |
| Which card? (optional) | OpenAI API | Not free: a fraction of a cent per question, a few cents per card lookup |

## What it does

- **Overview:** a daily allowance for the rest of the month, income against plan, the Living and Bills budgets broken down by group, and spending by month.
- **Budgets:** Living and Bills limits and expected income, set per month, with your recent averages as a guide.
- **Activity:** every transaction, with search, category, date range (presets or a custom range) and sorting. A chart sums up what's in view. Every filter is in the URL, so Back and Forward work. Tap a transaction to change its category, optionally for every purchase from that merchant. Pairs show as one row: rent paid through Bilt (the rent charge and the bank payment that clears it the same day) is one charge marked "paid from bank", and a charge refunded in full is struck through and marked "refunded", with the refund folded into it.
- **Shared with your partner:** mark a charge as shared (50/50 or any split) and only your share counts; add what she paid; her Zelles (and yours to her) settle up on their own. An Overview card shows who owes whom, with the history behind it.
- **Household:** two people sign in separately and connect their own banks. Share a posted purchase from Activity, choose each person's share, and record payments between you. Your budget counts your share; household history shows explicitly shared details. Activity lists your bank transactions at their full amounts.
- **Recurring:** subscriptions and bills on a calendar, with the next expected charge.
- **Accounts:** balances, connection status and a reconnect button.
- **Which card?:** say what you're buying ("walmart", "Frontier flight to Denver") and get your cards ranked best to worst by the value you'd get back, points or cash, from each card's public benefits, looked up on the web every 30 days (or with **Look up perks**). Uses the OpenAI API.
- **Invest:** what you put in, the gain, dividends, a value-over-time chart and your positions, one line per ticker even when it's held in several accounts (a stock in both a brokerage account and a Roth IRA shows once, "in 2 accounts"). Money put in counts deposits however the brokerage labels them: cash deposits (Fidelity), transfers in (Robinhood) and IRA contributions.
- **Email:** at 80% and 100% of a budget, for large charges (default over $200), a Monday weekly summary and an optional daily digest.
- **Sync:** every 2 hours on the server, whenever you open the app and the data is over 30 minutes old, or with the Sync button.

## Future plans

Not built yet.

- **Hide a transaction:** keep a transaction out of spending and budgets without deleting it, e.g. a purchase made for someone else or a one-off that shouldn't skew the averages.
### Two-person setup

The existing database belongs to the email in `OWNER_EMAIL`. Set this secret before deploying this version if you use Pocket ID or Cloudflare Access, even if you do not yet have a second user. The app will reject email sign-ins until that mapping exists. Password-only single-user installations continue to work.

For a second person, create a separate D1 database and add its binding to the appropriate environment in `wrangler.toml` (use the actual database ID returned by Wrangler):

```toml
[[d1_databases]]
binding = "PARTNER_DB"
database_name = "budget-partner"
database_id = "<new-database-id>"
```

Set `PARTNER_EMAIL` to the second person's verified sign-in email and allow both accounts in Pocket ID or the Cloudflare Access policy. The configured owner and partner emails are accepted by the app's Pocket ID allowlist. Set `PARTNER_ALERT_EMAIL` if their email alerts should go to a different address; without it, their email alerts are disabled. Each person can connect their own accounts through Plaid. The app records the assigned owner in each database and refuses a conflicting assignment, including when both bindings point to the same database. Keep the original `DB` binding attached to the original owner's data.

Settings → Household can create a household and invite the configured second email. Invitations appear when that person signs in; the app does not send an invitation email. To share a purchase, open a posted, unsplit spending transaction in Activity and choose **Share with household**. Only the description, category, date, total and shares are shared; the underlying bank record stays private. If the bank transaction is later changed, excluded, refunded, hidden or removed, the household entry is marked inactive and no longer affects either budget or the balance. The payer can remove it and share the updated transaction again. The older partner tracker remains private and separate.

## How it's built

```
public/            iPhone web app (plain HTML/CSS/JS, installable to the home screen)
src/index.js       API routes, sign-in check, cron entry point (Cloudflare Worker)
src/sync.js        Plaid /transactions/sync and investments -> D1, then pairs pay-offs and refunds
src/insights.js    overview math, budgets, recurring-charge detection, investment history
src/email.js       budget and large-charge alerts, daily and weekly summaries (Resend)
src/categories.js  Plaid category -> app category, budgets and groups
src/names.js       cleaning up raw bank descriptions
src/research.js    looks up each card's public benefits on the web (OpenAI web search)
src/cards.js       hand-kept card perks, the fallback when a lookup fails
src/advisor.js     Which card?: ranks your cards for a purchase (OpenAI Decisions API)
scripts/           import_items.py (reuse existing Plaid connections), wrangler.ps1, make-icons.ps1
plaid-test/        the original card-link test (local only)
```

Amounts follow Plaid: **positive means money out** and negative means money in (refunds, payments, income). Spending leaves out the `Income` and `Transfer` categories, so card payments and transfers between your own accounts are not double counted.

Driving your own car has its own **Car** category and group in the Living budget: gas, parking, tolls, and service and repairs. Insurance, car insurance included, stays under **Bills & Utilities**. Rides, transit and scooters stay under **Transport**, and a car loan under **Loans**.

Transfers that are really spending do count, in the Living budget. Zelle, Venmo and other payments with people go under **Zelle & Venmo**, in both directions, so what friends pay you back offsets what you spent. Cash withdrawals and wires out go under **Other**. These stay in `Transfer` and don't count:

- card payments
- moves between your own accounts
- brokerage transfers such as Fidelity
- deposits and wires coming in

A Zelle note can say what a payment is for. A roommate's share of rent ("rent" in the note) goes to **Housing**, and a share of a bill (utilities, power, internet, insurance) goes to **Bills & Utilities**. Both offset the bill in your Bills budget, not Living. When the note names a whole month that isn't the month it arrived in, the payment counts in that month: "12.01.26 - 12.31.26 Rent" paid in November offsets December's rent. Any transaction can also be moved to the month before or after with **Counts in** when you tap it.

Some charges come with their own money back, and these are paired after every sync:

- **Paid off at once** (Bilt rent): the rent charge and the bank payment for it land on the card the same day, for the same amount. The payment is filed as a `Transfer`, so the rent counts once, in **Housing**, instead of the two cancelling out.
- **Card payments from your bank**: money out of a bank account for exactly a payment one of your cards received, within 3 days, is a `Transfer`, even when the bank's description looks like spending (Bilt's "BILT CARD HOUSING"). The charges on the card are what count.
- **Refunded in full**: a credit on the same account for exactly a charge's amount, within 60 days, from the same merchant. The refund takes the charge's category so the two cancel everywhere, and Activity shows them as one struck-through charge. Partial refunds stay separate.

## Tools

Nothing is installed system-wide. [uv](https://docs.astral.sh/uv/) provides Python, and uv's `nodejs-wheel` package provides Node.js for Cloudflare's `wrangler`.

```powershell
.\dev.ps1                       # run locally at http://127.0.0.1:8787
.\scripts\wrangler.ps1 <args>   # any wrangler command
```

## Run locally

1. Copy `.dev.vars.example` to `.dev.vars` and fill it in. It's gitignored.
2. Run `.\dev.ps1`.
3. Link your accounts with the Plaid test page in `plaid-test/`, then import those connections. This uses no new Plaid slots:
   ```powershell
   uv run scripts/import_items.py http://127.0.0.1:8787
   ```
4. Open http://127.0.0.1:8787 and sign in with `APP_PASSWORD`.

## Deploy (free, always on)

1. Create a free account at https://dash.cloudflare.com/sign-up.
2. Log in and create the database:
   ```powershell
   .\scripts\wrangler.ps1 login
   .\scripts\wrangler.ps1 d1 create budget
   ```
   Paste the printed `database_id` into `wrangler.toml`.
3. Set the secrets. Each command prompts you to paste the value:
   ```powershell
   .\scripts\wrangler.ps1 secret put PLAID_CLIENT_ID
   .\scripts\wrangler.ps1 secret put PLAID_SECRET
   .\scripts\wrangler.ps1 secret put APP_PASSWORD
   ```
4. Deploy:
   ```powershell
   .\scripts\wrangler.ps1 deploy
   ```
   It prints your URL, for example `https://margin.<your-subdomain>.workers.dev`.
5. Import your Plaid connections into the deployed app:
   ```powershell
   uv run scripts/import_items.py https://margin.<your-subdomain>.workers.dev
   ```

### Use your own domain

If your domain is on Cloudflare, deploy with it and Cloudflare creates the DNS record and certificate:

```powershell
.\scripts\wrangler.ps1 deploy --domain money.example.com
```

Pass the same `--domain` on every deploy (it's a no-op when nothing changed), or add it once under the Worker's **Settings**, **Domains & Routes** in the Cloudflare dashboard. Your home-screen app and sign-in don't carry over from the workers.dev URL: add the app again from the new address and sign in there.

### Keep it private with Cloudflare Access

Your financial data deserves more than a password. In the Cloudflare dashboard, open the Worker, then **Settings**, **Domains & Routes**, and turn on **Cloudflare Access** for the workers.dev URL. Allow only your own email. Then copy the team domain (`<team>.cloudflareaccess.com`) and the application's AUD tag into secrets:

```powershell
.\scripts\wrangler.ps1 secret put ACCESS_TEAM_DOMAIN
.\scripts\wrangler.ps1 secret put ACCESS_AUD
```

With these set, the app checks the Access sign-in on every request and stops asking for `APP_PASSWORD`.

### Or sign in with Pocket ID

If you run [Pocket ID](https://pocket-id.org) (or another OpenID Connect provider), Budget can use it instead of the password:

1. In Pocket ID, add an OIDC client for Budget with the callback URL `https://<your app>/auth/callback` (add `http://127.0.0.1:8787/auth/callback` too for local dev). Restrict it to your user group if you like.
2. Set the secrets (locally, put them in `.dev.vars`):
   ```powershell
   .\scripts\wrangler.ps1 secret put OIDC_ISSUER          # e.g. https://id.example.com
   .\scripts\wrangler.ps1 secret put OIDC_CLIENT_ID
   .\scripts\wrangler.ps1 secret put OIDC_CLIENT_SECRET
   .\scripts\wrangler.ps1 secret put SESSION_SECRET       # random, 32+ characters
   .\scripts\wrangler.ps1 secret put ALLOWED_EMAILS       # comma-separated
   .\scripts\wrangler.ps1 secret put OWNER_EMAIL          # email of the existing database owner
   ```

Once these are set the app shows **Sign in with Pocket ID** and no longer accepts `APP_PASSWORD`. You stay signed in for 30 days per device. The configured `OWNER_EMAIL` and `PARTNER_EMAIL` can sign in even if absent from `ALLOWED_EMAILS`; remove a person's database assignment to revoke that access. Changing `SESSION_SECRET` signs everyone out.

### Email alerts

1. Sign up at https://resend.com and create an API key.
2. Set the key and the address alerts go to (the one you signed up with):
   ```powershell
   .\scripts\wrangler.ps1 secret put RESEND_API_KEY
   .\scripts\wrangler.ps1 secret put ALERT_EMAIL
   ```
3. In the app, go to **Settings**, then **Send test**.

Without your own domain, Resend only delivers to the address you signed up with. That's fine for personal alerts.

### Which card?

1. Create an API key at https://platform.openai.com/api-keys (API usage is billed separately from a ChatGPT subscription).
2. Set it:
   ```powershell
   .\scripts\wrangler.ps1 secret put OPENAI_API_KEY
   ```

Card benefits are looked up on the web: for each credit card, OpenAI searches the public pages (mostly the issuer's own) and returns earn rates, credits, fees and perks with the links it used, which the page shows under each card. The daily job re-checks a card every 30 days, and a new card gets looked up the next morning; **Look up perks** does it right away. Each lookup costs a few cents per card. If a lookup fails, the hand-kept list in `src/cards.js` is used. Bonuses that only apply on certain days, need an optional setting or rotate are listed as perks, not counted as earn rates. Asking a question uses OpenAI's Decisions API (`gpt-6-luna`), which only picks among given options: for each of your cards' bonuses it judges whether your purchase qualifies, and the app works out the value back (rate × what a point is worth) and sorts. An answer takes well under a second and costs a fraction of a cent. It sends those perks and what you typed, never balances or transactions (only how past purchases at a merchant you named were categorized). Card-linked offers such as Amex Offers need your bank login, so they're not included. `OPENAI_MODEL` sets the model for the perk lookups (a GPT-6 model; default `gpt-6-luna`).

### On your iPhone

Open your workers.dev URL in **Safari**, tap **Share**, then **Add to Home Screen**. Sign in once and it stays signed in on that device.

## Plaid notes

- The Trial plan allows **10 connections in total, and deleting one does not free a slot**. Don't unlink and relink for no reason. If a bank asks you to log in again, use **Reconnect** on the Accounts tab: that fixes the existing connection without using a new slot.
- Adding a new bank from the iPhone home-screen app may fail, because big banks open a login popup. Add new accounts from a computer browser.
- Some brokerages (Fidelity, for one) send no current holdings. Budget then rebuilds positions from the last 24 months of investment transactions and prices them with daily closes.
- A brokerage on a banking connection (Robinhood) needs your OK for investment data: tap **Allow** on the Accounts tab. If its accounts showed up as cards or bank accounts before that, **Hide** them rather than removing the connection.

## Security

- Plaid access tokens are stored only in your D1 database and are never sent to the browser.
- Put the app behind Cloudflare Access (above). Without it, `APP_PASSWORD` is the only lock, so make it long and random.
- `.dev.vars`, `plaid-test/config.json` and `plaid-test/items.json` hold secrets and are gitignored. Never commit them.
