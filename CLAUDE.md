# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Budget (formerly Margin): a personal budgeting app (Rocket Money–style). A single Cloudflare Worker serves a plain HTML/CSS/JS PWA from `public/` and a JSON API under `/api/*`, stores everything in Cloudflare D1, pulls bank data from Plaid, and sends email via Resend. There is no build step, no framework, and no test suite or linter.

## Commands

Nothing is installed system-wide: `uv` supplies Python, and `uv tool run --from nodejs-wheel` supplies Node for `wrangler`. The `.ps1` wrappers are for Windows; on Linux run the underlying commands directly.

```bash
# Local dev at http://127.0.0.1:8787 (secrets from .dev.vars, local D1 copy under .wrangler/)
uv tool run --from nodejs-wheel npx wrangler dev --port 8787 --ip 127.0.0.1     # = .\dev.ps1

# Any wrangler command (deploy, d1, secret put, tail, ...)
uv tool run --from nodejs-wheel npx wrangler <args>                             # = .\scripts\wrangler.ps1 <args>

# Query the local database
uv tool run --from nodejs-wheel npx wrangler d1 execute budget --local --command "SELECT ..."

# Import existing Plaid connections (from plaid-test/items.json) into a running instance
uv run scripts/import_items.py http://127.0.0.1:8787

# Original Plaid card-link test page (http://localhost:8000)
uv run plaid-test/server.py
```

`atlas.project.yaml` describes a local preview run as systemd unit `budget-tracker.service` on port 8788, health check `GET /api/ping`. It runs `npm run dev` in this folder's working tree (whatever branch is checked out) with secrets mounted from Sigillo as `.dev.vars`, against the local D1 copy.

**Deploying:** production is the Cloudflare Worker named `margin` (the app was renamed to Budget; the Worker kept its name so its secrets, domain and crons stay put) on a custom domain. Deploy only from a clean checkout of `main`, passing the domain each time so it stays attached: `uv tool run --from nodejs-wheel npx wrangler deploy --config wrangler.toml --domain <prod domain>` (the domain is a personal setting, so it is not in `wrangler.toml`). Always pass `--config wrangler.toml` and check the output says `Uploaded margin`: a stray `wrangler.json(c)` in a parent folder once made wrangler deploy a different Worker and move the domain onto it. The production D1 database is the one whose id is in `wrangler.toml`.

**Staging (test every change here before production):** `[env.staging]` in `wrangler.toml` is a second Worker, `margin-staging`, at `https://margin-staging.<your-subdomain>.workers.dev` (the deploy output prints it), bound to its own D1 database `budget-staging`. It has no crons and no Plaid, Resend or OIDC secrets, so it can't reach the banks, send mail, or use Pocket ID. It signs in with `APP_PASSWORD` only, sent as `Authorization: Bearer …`; the value is `STAGING_APP_PASSWORD` in Sigillo (dev env). Use it via `sigillo run -p <project> --env dev --command '…$STAGING_APP_PASSWORD…'` and never print it. Workflow:
1. On a branch, deploy with `wrangler deploy --config wrangler.toml --env staging` (check `Uploaded margin-staging`, never `margin`).
2. Test against staging: API with `curl`, pages in a headless browser. Schema migrations and one-time backfills in `ensureSchema` run there first, against the copy.
3. Only when the user says so, merge and deploy production as above.

`bash scripts/refresh-staging.sh` re-copies production into staging, replacing everything there and scrubbing the Plaid access tokens. Run it when staging's data is stale or a test has dirtied it. The free plan's 5M rows/day D1 read limit is **per account**, so staging and production share it; going over takes production down until 00:00 UTC. Keep test loops small.

Verify changes by running the app and hitting the API / UI; there are no automated tests.

## Architecture

**Worker (`src/`)**
- `index.js` — entry point. `fetch`: non-`/api` paths go to static assets (`ASSETS` binding, SPA fallback); every `/api` request first runs `ensureSchema`, then auth (a Cloudflare Access JWT if `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` are set; else, when OIDC is configured, the Pocket ID session cookie and nothing else; else `APP_PASSWORD` as a bearer token). Non-GET `/api` requests with a foreign `Origin` are refused (the session is a cookie). `/auth/*` also goes to the Worker (`run_worker_first`), then a small regex router (`route(method, '/api/x/:id', handler)`; handlers return plain objects, auto-JSON'd). `/api/ping` and `/api/logo/*` are unauthenticated. `scheduled`: cron every 2h syncs + checks alerts; the `0 13 * * *` cron also sends daily/weekly summaries.
- `db.js` — schema lives in code: `SCHEMA` (`CREATE TABLE IF NOT EXISTS`) plus `MIGRATIONS` (`ALTER TABLE` statements whose failure is swallowed as "already applied"). To add a column, append to `MIGRATIONS`; never edit an existing `CREATE TABLE` to add columns. Also shared SQL fragments (`COUNT_DATE`, `PREFS_JOIN`, `LOGO_SQL`) and date helpers (`localDate` uses the `TIMEZONE` var).
- `sync.js` — Plaid `/transactions/sync` (cursor per item) and investments → D1; categorizes on insert. After each sync `pairTransactions` links pairs: a payment that pays off one charge at once (Bilt rent) gets `paid_for` and becomes a Transfer; a full refund gets `refund_of` and takes its charge's category, and every spending total leaves out both (`NOT_REFUNDED` in `db.js`); a bank account's money out that matches a payment a card received gets `funds` and becomes a Transfer (so "BILT CARD HOUSING" on the bank doesn't count on top of the rent charge). Activity hides the linked row and marks the charge. It also runs `paybackStatements` (see "Paid back" below), which `PATCH /api/transactions/:id` runs too.
- `categories.js` — the budgeting model. Plaid categories map to app `CATEGORIES`; categories roll into `GROUPS`, groups into two `BUCKETS` (Living, Bills). The user sets only bucket limits (`bucket:Living`, `bucket:Bills`); `allocate()` splits each across its categories in proportion to 3-month averages. Also `countsInFromMemo` (Zelle memo → which month it counts in) and `categorize` (user rules override Plaid).
- `insights.js` — overview math, budget model, recurring-charge detection, investment holdings/history: each account's holdings list, or positions rebuilt from its transactions + daily prices when the brokerage sends none (Fidelity), merged into one line per ticker across accounts. `moneyIn` decides what counts as money put in: cash deposits/withdrawals, IRA contributions/distributions (but not a brokerage's IRA match, which is gain), and transfers with no security (how Robinhood sends deposits); shares transferred in (or out) from another brokerage count as money put in (or taken out) at their value that day: amount, else quantity × price, else quantity × that day's stored close (`transferPrices`).
- `email.js` — Resend alerts (80%/100% of budget, large charges) deduplicated via `alerts_sent`, plus summaries.
- `research.js` — looks up each credit card's public benefits with the OpenAI Responses API + `web_search` tool (model `gpt-6-luna`; `OPENAI_MODEL` may name another GPT-6 model, anything else is ignored) (strict JSON schema in the catalog's shape plus `sources`), saved per account in `card_perks` (keeps the last good lookup; `error` notes a failure). `POST /api/cards/refresh` runs it now; the `0 13 * * *` cron re-checks cards older than 30 days. `advisor.js` `yourCards` prefers the web lookup (`perks_from: 'web'`) over `cards.js`.
- `cards.js` — hand-kept fallback catalog of the user's card perks (earn rates keyed to app `CATEGORIES` or merchant names, `pointCents` for point value), matched to accounts by `official_name` regex or the `accounts.card_product` override. Add an entry when a new card is linked. `advisor.js` — `POST /api/cards/rank`: one call to OpenAI's Decisions API (`POST /v1/decisions`, model `gpt-6-luna`, plain `fetch`): a `choice` question for the purchase's category plus one `predicate` (yes/no) question per bonus rule of every card. A rule applies at 50%+, or 30%+ when it's a category bonus matching the category answer; the best applying rule (else the base rate) × `pointCents` gives each card's value, and the code sorts. Values and reasons are computed, not model-written. Needs `OPENAI_API_KEY`; `OPENAI_MODEL` only affects `research.js`.
- `oidc.js` — sign-in with Pocket ID (any OIDC provider): `/auth/login` (authorization code + PKCE, flow state in a short signed cookie), `/auth/callback` (verifies the ID token against the provider's JWKS, requires `email_verified` and checks `ALLOWED_EMAILS`, sets a 30-day HMAC-signed `budget_session` cookie, `__Host-` prefixed on https), `POST /auth/logout`. No server-side session store: rotating `SESSION_SECRET` signs everyone out; the allowlist is re-checked on every request.
- `labels.js` — trip/event labels (`labels` table; `transactions.label_id`, one per transaction; `label_manual` = added by hand). A label has a date range (no end = still going) and auto-tags, by `t.date`, untagged spending on visible credit/depository accounts: not Income/Transfer, not `paid_for`/`funds` rows, not merchants `recurring()` lists. Saving a label's dates tags it at once (narrowing drops auto-tags outside, keeps manual ones); `syncItem` runs `tagNewRows` after `refreshExtras`, only for labels whose range touches the new rows. Taking a label off a transaction records it in `label_removed`, so that label never auto-tags it again. Activity filters by `?label=<id>` and its summary returns `net` (the label's total). Settings and the Activity label menu create/edit/delete them.
- `split.js` — splitting a charge across categories. Pieces are real `transactions` rows: id `<parent>~s1…`, `split_of` = parent, own `category`/`amount` (`split_pct` if entered as a percent), `user_category=1`; `~s0` is the leftover in the parent's category (it follows the parent's category, and changing it changes the parent's). The parent gets `is_split=1`. `followSplits` copies date/account/name/merchant/pending/`budget_date`/label from parent to pieces (in `paybackStatements` and `followLabels`). `rescaleSplits` (start of `pairTransactions`) redoes splits whose parent amount changed: percent pieces rescale, dollar pieces stay, leftover absorbs it; unsplits if they no longer fit. Pending → posted moves pieces (and Zelles linked to them) to the posted id; a removed parent deletes its pieces. API: `GET`/`PUT`/`DELETE /api/transactions/:id/split` (any piece id resolves to its parent).
- `names.js` — cleanup of raw bank descriptions. `plaid.js` — thin Plaid client, `RECONNECT_CODES`.

**Frontend (`public/`)** — `app.js` is one large vanilla-JS file (URL-driven views with plain paths like `/accounts`, old `#/` links still work; Activity filters live in the URL). Login: a 401 from `/api` carries `login: 'oidc' | 'password'`; in OIDC mode the app redirects straight to `/auth/login` (except right after Sign out, tracked in `sessionStorage`). User-picked colors: `category_colors` table (`/api/category-colors`, merged over `CAT_COLORS` by `catColor`) and `accounts.color` (the `.custom` card look via `cardStyle`/`cardColor`). `sw.js` caches the shell (and skips `/api/` and `/auth/`): when changing `app.js`/`style.css`, bump `CACHE` in `sw.js` **and** the `?v=` query strings in both `sw.js` `SHELL` and `index.html` together.

## Domain rules that span files

- Amounts follow Plaid: **positive = money out**, negative = money in.
- `Car` (its own group in Living) takes Plaid's gas, parking, tolls and automotive services; insurance (car included) stays `Bills & Utilities`, rides/transit `Transport`, car loans `Loans`.
- Spending excludes `NON_SPEND` (`Income`, `Transfer`). Card payments, own-account moves, brokerage transfers and incoming deposits/wires stay `Transfer`. Zelle/Venmo (both directions) go to `Zelle & Venmo` and count in Living; cash withdrawals and outgoing wires go to `Other`.
- Zelle memos mentioning rent → `Housing`, bills (utilities/power/internet/insurance) → `Bills & Utilities`, so roommates' shares offset Bills, not Living.
- Paid back: the user links an incoming Zelle/Venmo to the charge it pays back from the Zelle's sheet ("Pays back…", `/api/transactions/:id/payback-candidates`, `PUT`/`DELETE /api/transactions/:id/payback`). Nothing links automatically. The Zelle gets `payback_of` = charge id and takes the charge's category and COUNT_DATE as its own `budget_date`, with `user_category=1` so sync keeps them, so the charge counts net with no change to the total queries. Its earlier state is kept in `payback_was` (JSON) and put back on unlink. `paybackStatements` (sync.js) keeps linked Zelles following their charge and unlinks them when the charge disappears. Several Zelles can link to one charge. `payback_memory` remembers sender → merchant, so that sender's next Zelle suggests the merchant first ("Like last time") and its Activity row shows a "Link to …?" hint. Linked Zelles stay visible in Activity as "Paid back <merchant>".
- A label with "Keep out of budgets" (`labels.exclude`) takes its transactions out of every total, like a hidden transaction: AND `NOT_EXCLUDED` (in `db.js`, next to `NOT_REFUNDED`) into any spending/income query. Activity still lists them; its summary skips the fragment only when filtered to that label. Large-charge alerts skip them too.
- Split charges: a split parent counts nowhere and its pieces count instead. `NOT_REFUNDED` includes `NOT_SPLIT` (`t.is_split IS NOT 1`) and checks refunds against `COALESCE(t.split_of, t.id)`, so a refunded parent's pieces drop out too; queries without `NOT_REFUNDED` (income, recurring, Activity's list) add `NOT_SPLIT` themselves. Pairing, merchant-wide recategorize and label auto-tagging look at parents only (`split_of IS NULL`); pieces follow the parent's label, and a label set on a piece goes on the parent. A Zelle pays back one piece, not the parent. Splits are never remembered per merchant.
- Budget month is `COALESCE(t.budget_date, t.date)` (`COUNT_DATE`) — always use it for budget/spending totals, not `t.date`. `budget_date` is set from memos naming another month or by the user's "Counts in" choice.
- Budgets carry forward: `budget_months` rows apply to that month and later until overridden; `budgets` is the fallback for earlier months; `monthly_limit 0` means "no budget". Expected income is stored the same way under `INCOME_KEY`.
- Plaid Trial allows 10 connections total and deleting one does not free a slot — never unlink/relink; use Reconnect (update mode) instead.

## Secrets and config

Secrets go in `.dev.vars` locally (see `.dev.vars.example`) and `wrangler secret put` in production: `PLAID_CLIENT_ID`, `PLAID_SECRET`, `APP_PASSWORD`, optional `RESEND_API_KEY`, `OPENAI_API_KEY` (+ `OPENAI_MODEL`), `ALERT_EMAIL`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`. Pocket ID sign-in needs all of `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_SECRET` (it stays off if any is empty, and `/auth/login` then names the missing ones) plus `ALLOWED_EMAILS` (comma-separated; empty lets no one in); the provider's callback URL is `<origin>/auth/callback`. Once OIDC is on, `APP_PASSWORD` no longer opens the app. Locally the values come from Sigillo (the project the systemd unit names); new secrets on the Worker can need a redeploy before they show up. `PLAID_ENV` and `TIMEZONE` are `[vars]` in `wrangler.toml`. `.dev.vars`, `plaid-test/config.json` and `plaid-test/items.json` hold secrets and are gitignored. Plaid access tokens must never be sent to the browser. The repo is public — keep personal settings out of code.

## Commit style

Commit subjects describe the user-visible behavior in plain sentence form, no prefixes (e.g. "Activity filters live in the URL, so Back and Forward step through them").
