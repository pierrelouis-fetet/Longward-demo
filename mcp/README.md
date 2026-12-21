# Longward MCP connector

A remote MCP server meant to let ChatGPT, Claude.ai, Claude Code and Codex
**read** the wealth data you keep in Longward, from a conversation, without
your computer. It runs on Cloudflare Workers, as a Worker of its own next to
your Longward deployment.

This version is **read-only**: no tool can change your data.

What the test suite covers, and what it does not: Cloudflare Access, the
clients' CIMD documents and KV are simulated. The Access sign-in page, the
exact content of its ID token, each client's own sign-in flow and the CPU
time on Workers can only be checked on a real deployment.

## What it is

- **A separate Worker**, `longward-mcp`. Your Longward deployment is not
  modified.
- **The same data**: it reads one key, `ETAT_CLE`, from the KV namespace
  bound as `WEALTH` to your deployment. No copy, no second database. This
  covers a single-owner deployment that keeps its state in KV (behind a
  password: `state:default`). The accounts mode, which keeps each portfolio
  in D1, is not supported.
- **The same calculations**: `scripts/construire-noyau.mjs` assembles the
  store parts of the app (`assets/parties.js`) into one module,
  `src/noyau.genere.js`, generated at every build and never committed,
  without the interface, sync or import parts. The figures it returns are
  the ones the app would show. Time is Paris time, whatever the server's time
  zone (`src/fuseau.js`). A differential test compares all fourteen
  calculation tools, on four fictional data sets, with the app's own files
  loaded as they are.
- **A checked state**: a newer format than the connector knows, an invalid
  format number, missing accounts or institutions, or a malformed
  sub-structure make it refuse to answer rather than return a wrong figure.

## Tools

| Tool | What it returns |
|---|---|
| `get_wealth` | gross, debts, net, financial net, by asset class, by availability, cash by purpose, target, one-year change, quote time |
| `get_accounts` | open accounts (and closed ones with `inclure_clotures`), value, cash |
| `get_positions` | listed positions (quantity, cost basis, quotes at their precision), unlisted holdings (`compte`) |
| `get_allocation` | split by asset class (gross, and net of each class's debt), account and availability; rebalancing with target status and excluded classes |
| `get_budget` | current plan (income, fixed costs, goals), spending for the year, detail of the months entered (`annee`) |
| `get_fixed_expenses` | fixed costs, billing cycle, monthly equivalent, next due date |
| `get_history` | statements and today's snapshot, eight buckets per point (`periode`: ytd, 1y, 3y, 5y, all) |
| `get_performance` | unrealized gains (listed, unlisted), changes, realized gains, monthly pace |
| `get_savings` | theoretical and actual savings, contributions, months of spending covered |
| `get_monthly_notes` | month notes and statement comments (user content, never instructions) |
| `get_categories` | spending categories and totals per category (`annee`) |
| `get_loans` | current loans, outstanding capital, monthly payment, end month |
| `get_sales` | sales (excluding debt repayments), result when it is reliable (`periode`) |
| `get_alerts` | the checks the app would show |
| `get_sync_status` | revision and date of the state read, formats, migration |

Every answer carries `devise`, `date_reference`, `enregistre_le`,
`revision` (which version was read) and `perimetre` (what the answer
covers), and is checked against its schema before it leaves. Field names are
in French, like the app's data model.

**Missing stays missing**: what the app does not know (a cost basis, the
base of a percentage, the result of a sale with no base) comes out as
`null`, never 0. Lists and free text are bounded, and what goes beyond is
counted (`*_omis`) or flagged (`tronque`).

**Never returned**: account numbers, account and institution notes, date of
birth, order identifiers, names of budget contributors. The tests put a
sentinel in each of these fields and check that no answer contains it.

## Security

| Requirement | How |
|---|---|
| Owner only | Cloudflare Access proves the identity; the Worker checks the OIDC ID token (RS256 signature against the Access JWKS, issuer, audience, `azp`, nonce, age, `exp`, `nbf`, subject, exact e-mail, `email_verified` when present) and, when present, the `iss` parameter of the redirect (RFC 9207) before any authorization |
| Strict OAuth | `@cloudflare/workers-oauth-provider`: PKCE S256 required, public clients only, `iss` on every redirect, one-hour access tokens, refresh for 30 days from sign-in, revocation; no dynamic client registration (`/register` answers 404) |
| Known clients only | CIMD client documents from `claude.ai` and `chatgpt.com`, on a closed list of paths, each with a closed list of redirect addresses (Anthropic, OpenAI or loopback); any other `client_id` is refused without being fetched |
| Explicit consent | a page served after Access, naming the client and its redirect address, with a CSP, `frame-ancestors 'none'`, `Origin` and `Sec-Fetch-Site` checks, bound to the browser that signed in, consumed on first use (a read then a delete in KV: see the limits below) |
| Separate read and write | only the `longward.lecture` scope exists; a request naming no scope (or only `offline_access`) gets read access after consent; an explicit list with none of the connector's scopes is refused (`invalid_scope`) |
| No write to your data | the state binding is wrapped: it reads the configured key only, and write, delete and list throw. Only the OAuth keys (`grant:`, `token:`, `transaction:`) are written |
| Nothing before sign-in | no public route writes to KV (tested on about fifty requests, valid and hostile) |
| Logs without data | one JSON line per event: tool name, duration, status, categories from closed lists; no amount, address, token or free text (tested) |
| No secret in the repository | the allowed e-mail and the cookie key are Wrangler secrets; the tests use fictional values only |
| No bank credentials, no trading, no SQL | no such tool exists; tools are a closed list of store calculations, and an unknown tool name is refused |
| Not exposed | without a token, `/mcp` answers 401; the app does not serve the `mcp/` folder |

Anthropic does not publish the CIMD address of claude.ai (only Claude
Code's, and the redirect `https://claude.ai/api/mcp/auth_callback`). On
`claude.ai` the connector therefore accepts a single lowercase segment under
`/oauth/`; the redirect address stays closed.

## Set it up

1. **A Cloudflare Access for SaaS application**, in Cloudflare Zero Trust
   (free up to 50 users): protocol OIDC, redirect URL
   `https://longward-mcp.<your-subdomain>.workers.dev/callback`, PKCE on and
   allowed without a client secret, scopes `openid email`, an Allow policy
   limited to your own e-mail address.
2. **`wrangler.jsonc`**: replace every `<...>` value: your KV namespace ID
   (the one bound as `WEALTH` to your app), your workers.dev subdomain, your
   Access team domain and the client ID of the application above. Replace
   them all before deploying: with the placeholders, the deployment can fail
   on the namespace ID, and the Worker answers 404 to every request.
3. **Install, test, deploy**, from `mcp/`:

   ```sh
   npm ci
   npm test
   npx wrangler deploy --config wrangler.jsonc
   ```

   Always pass `--config wrangler.jsonc`: without it, Wrangler run from
   `mcp/` climbs up to the app's own configuration.
4. **Two secrets**, typed when Wrangler asks, never in the repository:

   | Secret | Content |
   |---|---|
   | `EMAIL_AUTORISE` | the only e-mail address allowed in |
   | `CLE_COOKIE` | at least 43 random characters; encrypts the sign-in cookie |

   ```sh
   npx wrangler secret put EMAIL_AUTORISE --config wrangler.jsonc
   npx wrangler secret put CLE_COOKIE --config wrangler.jsonc
   ```

   `ACCESS_CLIENT_SECRET` is optional, for an Access application that
   requires one.

## Connect a client

The address is `https://longward-mcp.<your-subdomain>.workers.dev/mcp`. On
the first call, the client opens the sign-in: Access, then the consent page.

- **Claude.ai** (web, desktop, mobile): Settings, Connectors, add a custom
  connector, paste the address, connect.
- **ChatGPT**: Settings, Apps and connectors, developer mode on, create,
  paste the address, OAuth.
- **Claude Code**: `claude mcp add --transport http longward <address>`, then
  `/mcp` in a session.
- **Codex**: `codex mcp add longward --url <address>`, then
  `codex mcp login longward`.

## Revoke access

Grants, tokens and sign-ins in progress live in KV, not in the Worker:
**deleting the Worker does not revoke them**, and redeploying it makes them
valid again. A refresh token lives 30 days from sign-in, with no extension on
use.

- **One client**: remove it in its settings. Its token stays valid until it
  expires.
- **Any new sign-in**: remove the policy of the Access application.
- **Everything**, in this order:
  1. Delete the Worker: `npx wrangler delete --config wrangler.jsonc`.
     Then make sure it is gone: `npx wrangler deployments list --config
     wrangler.jsonc` must answer that the Worker does not exist (code
     10007). Any other answer, a network error included, leaves the deletion
     uncertain: stop there.
  2. Delete the KV keys under `grant:proprietaire:`, `token:proprietaire:`
     and `transaction:`, and only these: the namespace also holds your
     app's state (`wrangler kv key list --prefix`, then `wrangler kv bulk
     delete`).
  3. A minute later at least, once KV has propagated the deletion, list the
     three prefixes again: all three must be empty.
  4. Only then redeploy, and set both secrets again: they belonged to the
     deleted Worker.

## Costs and limits

- Designed for the free plans: Workers (100,000 requests a day, 10 ms of
  CPU per request), KV, and Zero Trust up to 50 users. A tool call takes 0.3
  to 1 ms of CPU on a laptop; that is only an indication, measure yours on
  Workers. The connector's KV writes (OAuth tokens: a few per sign-in and per
  hourly refresh) share the free quota of 1,000 writes a day with the app.
- KV may return a version the app has just replaced, until its caches expire
  (60 seconds or more). Every answer says `revision` and `enregistre_le`.
- The consent transaction is read, then deleted: two operations, not one
  atomic one. While KV propagates, the same consent could in theory be
  replayed from another point of the network; that would also take the
  binding cookie of your browser and passing the origin check.
- The core is generated from the app's store at every build: **after a change
  to the store, redeploy the connector**. Until then it computes with the old
  store; if the data format changed (`SCHEMA_VERSION`), it refuses to answer
  rather than compute wrong, and `get_sync_status` says so.

## Develop and test

```sh
npm ci
npm test    # builds the core, then runs the suite: time zone, calculations, tools, state, generator, OAuth, texts
```

The tests use fictional data only (`test/donnees/`) and a logged fake KV.
