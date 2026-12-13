# Plan: letting AI agents call Budget (MCP + API)

Status: research only, not built. New features need the user's go-ahead (feature freeze).

## Recommendation

Add a **remote MCP endpoint at `/mcp` in the existing `margin` Worker**, using Cloudflare's stateless
`createMcpHandler`. It needs no Durable Objects, so it stays on the free plan. Build it in two phases:

- **Phase 1: personal access tokens.** Two long random secrets, `MCP_TOKEN_READ` (read-only) and `MCP_TOKEN_WRITE`
  (read-write), sent as `Authorization: Bearer …`. This covers Claude Code, Claude.ai (web, desktop and mobile,
  through a custom connector's request headers) and scripts. No KV and no OAuth code.
- **Phase 2: OAuth with Pocket ID upstream, only if ChatGPT is wanted.** ChatGPT accepts OAuth or no auth, never
  API keys. Use `@cloudflare/workers-oauth-provider` with the Worker as the OAuth server and Pocket ID as the login,
  plus one KV namespace. This also gives Claude.ai a proper sign-in.

Why this shape:
- There's a single user, so per-user identity adds nothing, and Claude officially supports static headers.
- The tools call the existing route handlers in-process, so no logic is duplicated.
- It's one deploy and one D1 binding, and it follows the same staging-first flow.

A local stdio server can't serve Claude.ai or ChatGPT, and it would still need a bearer path in production, so
remote is the better choice.

## What the code has today

- **Router:** `route(method, pattern, handler)` in `src/index.js`. Handlers take `(env, req, url, params)` and
  return plain objects. Dispatch happens inside `fetch()`, after `ensureSchema`, the Origin check and
  `authorized()`.
- **Auth:** the order is Cloudflare Access, then the OIDC session cookie, then `APP_PASSWORD` (only when OIDC is
  off). In production no bearer works today, so agents need a new auth path.
- **Origin check:** agents send no `Origin` header, so it passes. Bearer auth isn't open to CSRF.
- **Plaid tokens:** `access_token` is only read in `sync.js`, `webhooks.js` and the link-token, exchange and import
  routes. None of the read routes the tools would use select it.
- **D1 cost:** there's no index on `COALESCE(budget_date, date)`, so month and date filters scan the whole
  transactions table, and `/api/transactions/summary` runs three such queries. `recurring()` scans 400 days.
  Adding an expression index through `MIGRATIONS` is worth considering.

## Phase 1 implementation outline

1. **Packages** (wrangler bundles them, so there's no build step): `agents`, `@modelcontextprotocol/server`
   (MCP SDK v2) and `zod`. `McpAgent` is deprecated; use the stateless `createMcpHandler`. Pin the versions.
2. **`src/index.js`:** pull the route loop out into `export async function dispatch(env, req, url)`. `fetch()`
   keeps the Origin and auth checks, then calls it. Add `if (url.pathname === '/mcp') return mcp(req, env, ctx);`
   before the `/api/` branch.
3. **`src/mcp.js` (new):**
   - `createServer(scope)` registers the tools. Each one builds a synthetic `Request` (for example
     `GET /api/transactions?...`) and calls `dispatch()`, so every filter and the `NOT_REFUNDED`/`NOT_EXCLUDED`
     rules are reused.
   - `mcp(req, env, ctx)` runs `ensureSchema` and checks the bearer against both tokens with `timingSafeEqual`.
     With no valid token it returns `401` with `WWW-Authenticate: Bearer`.
   - Write tools are registered only for the write token.
   - A token in the query string is never accepted.
4. **`wrangler.toml`:** add `"/mcp"` to `run_worker_first` in both the top-level and `[env.staging.assets]`
   blocks (otherwise the SPA fallback serves `index.html`). Add `nodejs_compat` if the SDK needs it.
5. **Secrets:** create `MCP_TOKEN_READ` and `MCP_TOKEN_WRITE` (32+ random bytes each) with `wrangler secret put`,
   on staging first, then production. Keep them in Sigillo, and put placeholders in `.dev.vars.example`.
6. **Test on staging:** run `npx @modelcontextprotocol/inspector` against `https://margin-staging…/mcp`, then
   `claude mcp add`. Keep loops small, because staging and production share the 5M reads/day limit.
7. **Optional:** accept `MCP_TOKEN_*` as a bearer on `/api/*` even when OIDC is on, with the read token limited to
   GET requests. That makes the REST API scriptable.

## Phase 2: OAuth with Pocket ID upstream

- Wrap the Worker in the single-Worker `OAuthProvider` from `@cloudflare/workers-oauth-provider`:
  - `apiRoute: '/mcp'`, with the existing app as `defaultHandler`
  - authorize, token and registration (DCR) endpoints, or `clientIdMetadataDocumentEnabled: true` (CIMD)
  - `scopesSupported: ['budget:read', 'budget:write']`
- **`/authorize`:** reuse `oidc.js` to redirect to Pocket ID with PKCE (`state` carries the pending OAuth request),
  then verify the ID token, `email_verified` and `ALLOWED_EMAILS`. Show a consent page (client name, redirect host,
  read vs write), then call `completeAuthorization({ props: { email }, scope })`.
- **Why the Worker is the OAuth server:** Pocket ID shows no support for DCR or CIMD, or for issuing tokens with
  the MCP resource as the audience.
- **Scopes:** the library advertises them but doesn't enforce them. Check the scope in each write tool and return
  403 `insufficient_scope`. The default scope is `budget:read`.
- **Requirements:**
  - KV namespace `OAUTH_KV` (free tier: 100k reads and 1k writes a day)
  - compatibility flag `global_fetch_strictly_public` (for CIMD)
  - a second callback URL on the Pocket ID client
- **Redirect URIs:** Claude.ai uses `https://claude.ai/api/mcp/auth_callback`. Claude Code uses a loopback address
  on any port. ChatGPT shows its own on the connector page.

## Auth flow per client

| Client | Phase 1 (token) | Phase 2 (OAuth) |
|---|---|---|
| Claude Code | `claude mcp add --transport http budget https://<domain>/mcp --header "Authorization: Bearer ${BUDGET_MCP_TOKEN}"` (`.mcp.json` expands `${VAR}`; `headersHelper` can fetch it from Sigillo) | `claude mcp add --transport http budget https://<domain>/mcp`, then `claude mcp login budget` |
| Claude.ai / Desktop / mobile | Settings → Connectors → Add custom connector → URL plus the request header `Authorization: Bearer <token>` | Add the URL without headers; Claude discovers the auth server from the 401 and signs in through Pocket ID |
| ChatGPT (developer mode) | Not supported | OAuth (CIMD or DCR, S256 PKCE, `resource` parameter); it confirms write tools unless they're marked `readOnlyHint` |
| Scripts | Bearer token to `/mcp`, or to `/api/*` with step 7 | Same token |

Is a token safe enough for one user? Yes, with these rules:
- 256-bit random tokens, compared in constant time
- separate read and write tokens, with agents getting the read token by default
- never in a URL
- rotated by replacing the secret

A leaked token can read your financial data until it's rotated.

## Proposed tools

**Read** (`readOnlyHint: true`, read token):

| Tool | Route | Notes |
|---|---|---|
| `get_overview(month?)` | `GET /api/overview` | Spending, budgets, what's left, net worth |
| `get_budgets(month?)` | `GET /api/budgets` | |
| `spending_summary(month \| from/to, category?, label?, account?, merchant?, q?)` | `GET /api/transactions/summary` | A month or a window of at most about 12 months is required; leave out the daily series |
| `list_transactions(filters, limit ≤ 50, max 200, offset, sort)` | `GET /api/transactions` | Trimmed fields: id, date, budget_date, merchant, amount, category, account, label, pending |
| `list_labels()` | `GET /api/labels` | Turns "Disney" into a label id |
| `list_accounts()` | `GET /api/accounts` | Trimmed |
| `list_recurring()` | `GET /api/recurring` | Heavy (400 days), so call it sparingly |
| `list_categories()` | `CATEGORIES`, `GROUPS`, `BUCKETS` from `categories.js` | |
| optional `monthly_totals()` | `GET /api/months` | |
| optional `best_card(purchase)` | `POST /api/cards/rank` | Costs OpenAI money per call |

**Write** (write token or `budget:write`, `readOnlyHint: false`):

| Tool | Route | Notes |
|---|---|---|
| `recategorize_transaction(id, category, applyToMerchant=false)` | `PATCH /api/transactions/:id` | `applyToMerchant` is marked `destructiveHint` and needs `confirm: true` |
| `set_counts_in_month(id, month)` | `PATCH /api/transactions/:id` with `countIn` | |
| `label_transaction(id, label_id)` / `unlabel_transaction(id)` | `PUT` / `DELETE /api/transactions/:id/label` | |
| `create_label(...)` / `update_label(id, ...)` | `POST` / `PATCH /api/labels` | |
| optional `link_payback` / `unlink_payback` | `PUT` / `DELETE /api/transactions/:id/payback` | |
| optional `set_budget(bucket, amount, month)` | `PUT /api/budgets` | |

**Never exposed:**
- `/api/link-token`, `/api/exchange`, `/api/items/*`, `/api/admin/import-items`
- `/api/sync`
- `/api/settings`, `/api/test-email`, `/api/send-summary`
- label and rule deletes, and account hide/unhide

## Keeping D1 reads small

- Every summary and list tool requires a month or a date window, with hard caps on `limit`.
- Tool descriptions tell agents to call `get_overview` before drilling down.
- Responses are trimmed JSON, which also saves the agent's context.
- A per-day call cap (for example 200 MCP calls) is kept in the Cache API or a D1 settings row.
- Consider the `COALESCE(budget_date, date)` expression index.

## OpenAPI / REST option

A hand-written `public/openapi.json` (OpenAPI 3.1) for the routes above works for scripts with the bearer path
from step 7. It also works for a ChatGPT Custom GPT "Action" using the read token as an API key, a stop-gap if
ChatGPT matters but phase 2 doesn't.

## Risks and costs

- **Money:** Workers, KV and D1 stay free, with no Durable Objects. The only extra cost is OpenAI, if `best_card`
  is exposed.
- **D1 outage:** agents retry and fan out, so the caps and the daily limit matter (5M reads/day shared with
  staging).
- **CPU:** the free plan allows 10 ms per request. Test the heavy tools (overview, recurring) on staging.
- **Bundle size:** the free plan limit is 3 MB compressed. Check it after adding the packages.
- **Library churn:** Cloudflare's MCP APIs changed recently. Pin the versions.
- **Prompt injection:** merchant names and memos are text other people control. Write tools need confirmation, and
  no tool sends data anywhere else.
- **Reliability:** there are reports of intermittent Claude.ai OAuth connector failures, so static headers are the
  more robust path for Claude.

## Sources

- Cloudflare MCP transport (`createMcpHandler`, stateless, `McpAgent` deprecated): https://developers.cloudflare.com/agents/model-context-protocol/transport/
- Cloudflare MCP authorization: https://developers.cloudflare.com/agents/model-context-protocol/authorization/
- Remote MCP guide: https://developers.cloudflare.com/agents/guides/remote-mcp-server/
- workers-oauth-provider: https://github.com/cloudflare/workers-oauth-provider
- KV pricing: https://developers.cloudflare.com/kv/platform/pricing/
- MCP authorization spec: https://modelcontextprotocol.io/specification/latest/basic/authorization
- Claude connector auth: https://claude.com/docs/connectors/building/authentication.md, https://claude.com/docs/connectors/custom/add-unlisted
- Claude Code MCP: https://code.claude.com/docs/en/mcp
- ChatGPT developer mode: https://developers.openai.com/api/docs/guides/developer-mode
- ChatGPT MCP auth: https://developers.openai.com/plugins/build/auth
- Claude.ai MCP issue reports: https://github.com/anthropics/claude-ai-mcp/issues
