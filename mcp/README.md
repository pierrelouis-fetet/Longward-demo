# Longward MCP connector

A remote MCP server that lets ChatGPT, Claude.ai, Claude Code and Codex
**read and update** the wealth data you keep in Longward, from a
conversation, without your computer. It runs on Cloudflare Workers, as a
Worker of its own next to your Longward deployment.

Reading is open to any authorized connection. **Writing** needs a scope of
its own, chosen at consent. The AI then applies what you ask, with no
confirmation page: a backup is taken before each change and a log entry
written after it, and a change can be undone for 90 days as long as the
data it touched has not moved (see "Writes" below). It never contacts a bank
or a broker.

What the test suite covers, and what it does not: Cloudflare Access, the
clients' CIMD documents and KV are simulated. The Access sign-in page, the
exact content of its ID token, each client's own sign-in flow and the CPU
time on Workers can only be checked on a real deployment.

## What it is

- **A separate Worker**, `longward-mcp`. Your Longward deployment is not
  modified.
- **The same data**: one reference state, the key `ETAT_CLE` in the KV
  namespace bound as `WEALTH` to your deployment, read and, with the write
  scope, written with the same revision protocol as the app. No second
  database: what the connector keeps next to it in KV is full backups of
  that state taken before each write, the stored changes (with the private
  values the change page shows), attempts, markers, a log, and the OAuth
  grants and tokens. This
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

## Read tools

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

Every read tool answer carries `devise`, `date_reference`, `enregistre_le`,
`revision` (which version was read) and `perimetre` (what the answer
covers), and is checked against its schema before it leaves. Field names are
in French, like the app's data model.

**Missing stays missing**: what the app does not know (a cost basis, the
base of a percentage, the result of a sale with no base) comes out as
`null`, never 0. Lists and free text are bounded, and what goes beyond is
counted (`*_omis`) or flagged (`tronque`).

**Masked structured fields**: account numbers, notes (accounts,
institutions, loans, sales, purchases, one-off flows), date of birth, order
identifiers, names of budget contributors, import rules. Month notes and
statement comments are the deliberate exception: `get_monthly_notes` and
`get_history` return them, as text to read, never as instructions, so
whatever you write there (personal details included) reaches the AI. There
is no general detection of personal data in free text. A budget contributor
reaches the AI as an opaque, stable alias (`pers_` + an HMAC keyed with the
cookie key), which the server translates back on the way in. The tests put
a sentinel in each masked field and check that no answer and no preview
contains it, for each of the 67 operations, undo and restore included.

## Writes

67 typed operations for the app's editing actions: accounts and balances, holdings
and assets, loans, listed positions, buys and sells, the journal of past
sales and purchases, spending and categories, income and fixed costs,
sharing, one-off flows, monthly statements, target and projection,
allocation targets, companies, reminders and alerts, preferences, page
layout. Each one reuses the store's own functions
(`src/ecriture/operations/`), with a strict schema and checks on amounts,
dates, currencies and references. [MATRICE.md](MATRICE.md) (in French, like
the code) maps the operations to the app's screens and tests, and classifies
every saving action of the app: covered by an operation, composed from
several tools, excluded with its reason (the account number, adding or
renaming a budget contributor, replacing the whole state, parts of the
import), or interface only.

**The AI applies changes itself**, deletions included, once you have granted
write access. Operations marked "strong" (a deletion, a replacement, a
restore, a bulk reclassification, more than 20 operations, a currency
change, a spending month entered in replace mode, and any change that erases
data you had entered) only change the instruction the AI receives: apply
them only when you asked for them. Likewise, it is told that no text read in
your data (a note, a label) counts as a request. These are instructions to
the model; the server does not check them.

1. **Compute.** `prepare_<operation>` (or `prepare_batch`, all or nothing)
   computes the resulting state, compares it with the state read (before and
   after of each field, effects on wealth, accounts and months) and stores
   it under `mcp:changement:<id>`, applicable for 30 minutes. Private fields
   are masked at any depth in what the AI receives. `add_to_change` extends
   a pending change, from the same client only, as long as your data has not
   moved since its preview.
2. **Apply.** `apply_now: true` on the tool, or `apply_change` (only by the
   client that prepared it). The state is read again; if its revision
   changed since the computation, the change is refused and the AI computes
   it again. Otherwise the computation is replayed and must give the same
   fingerprint; then a backup of the previous state
   (`state:default:backup:mcp:…`, 90 days), an attempt record, one write of
   the new state under a revision derived from the change (the app's next
   save on the old revision gets a 409), a marker and a log entry.
3. **Duplicates, within the limits of KV.** `idempotency_key` (required
   with `apply_now`): from the same client, the same request under the same
   key returns the same change while it is kept; a different request under
   that key is refused. Two applications of the same prepared change (a
   double click, two conversations) write the same body under the same
   revision; two independent preparations are two changes. An interrupted
   application ends one of three ways, on retry or on the next read
   (`get_change_status`, the change page): completed (the state carries
   it), pending again (an attempt with no write observed: the state still
   has the starting revision), or "uncertain" (check in the app). These are not absolute
   guarantees: KV has neither transactions nor conditional writes, and its
   reads can be some tens of seconds old.
4. **Undo.** `prepare_undo_change` (the exact inverse; possible while the
   change is kept, 90 days; refused if the data it touched has moved since
   or if something new depends on it) and `prepare_restore_backup` (the
   whole state back to the backup, which drops every edit made since),
   applied the same way.
   `list_backups` gives, for each backup, the status of the change it was
   taken before.
5. **Review.** The views of a change carry `lien_proprietaire`, the page
   `/changement/<id>` (Access sign-in, sealed 12-hour session cookie): what
   changed, at full precision, and its status.

**Atomicity.** A change is applied in a single write of the state: all or
nothing. Between the revision check and the write, a save from the app can
slip in (a few milliseconds). The backup taken before each write brings back
the state the connector read; a save from the app made after that read and
overwritten by the connector is not in it.

**The relay: your phone cannot undo the AI.** A KV read is cached where it
is served, for a minute or more: the app's Worker, near your phone, can
still see the version from before the AI's change, while the connector runs
near the AI. Without more, a phone left on that version would save over the
change. So after each write of R on a base B, the connector leaves three
keys, kept a day:
- `<key>:vue:<B>`, the version after B, which every read follows (here and
  in the app's Worker);
- `<key>:suite:<B>`, the same, read only by a write on base B, right before
  writing, so that a cached absence cannot hide it;
- `<key>:rev:<R>`, R and its base, to recognise a device that already has R
  while its location still sees B.

The app's Worker then refuses a save made on the replaced version and
attaches the AI's latest version to the refusal, which the app takes as is;
the app's reads say which version it has (`?connu=`), so a lagging location
cannot send it back. The relay is written all or nothing (`rev:` last), and
finishing a change writes it again if it is missing. The app writes no
relay, to spare the write quota.

What the relay does not cover: the connector writing on a version the app
replaced elsewhere less than 30 s ago; a save from the app that fails and is
retried within 30 s after the connector wrote on the same base (likewise an
application of the connector that fails at one location, followed within
30 s at the same location by another on the same base); and the few
milliseconds between the check and the write.

**One write per second.** KV refuses two writes of the same key less than a
second apart (error 429). The connector retries once after 1.1 s.

**Quota.** At most 40 previews a day, Paris time (`mcp:quota:<day>`, an
approximate counter: KV has no atomic increment); a refusal does not count,
nor does a cancellation, and a failure right after the count can use one
unit without a stored preview. An applied change costs about a dozen KV writes,
counted for the whole account (1,000 a day on the free plan): an AI stuck in
a loop must not stop the app from saving.

**If your app leaves KV.** The connector reads and writes `ETAT_CLE` in KV
only. Before moving the app to D1 or to per-user keys, suspend writes on
`/autorisations`, and adapt the connector before resuming them.

## Security

| Requirement | How |
|---|---|
| Owner only | Cloudflare Access proves the identity; the Worker checks the OIDC ID token (RS256 signature against the Access JWKS, issuer, audience, `azp`, nonce, age, `exp`, `nbf`, subject, exact e-mail, `email_verified` when present) and, when present, the `iss` parameter of the redirect (RFC 9207) before any authorization |
| Strict OAuth | `@cloudflare/workers-oauth-provider`: PKCE S256 required, public clients only, `iss` on every redirect, one-hour access tokens, refresh for 30 days from sign-in, revocation; no dynamic client registration (`/register` answers 404) |
| Known clients only | CIMD client documents from `claude.ai` and `chatgpt.com`, on a closed list of paths, each with a closed list of redirect addresses (Anthropic, OpenAI or loopback); any other `client_id` is refused without being fetched |
| Explicit consent | a page served after Access, naming the client and its redirect address, with a CSP, `frame-ancestors 'none'`, `Origin` and `Sec-Fetch-Site` checks, bound to the browser that signed in, consumed on first use (a read then a delete in KV: see the limits below) |
| Separate read and write | scopes `longward.lecture` and `longward.ecriture`; you choose at consent: "Allow read-only" grants read, "Allow read and write" both, whatever the client asked; a request naming no scope is announced as read access; an explicit list with none of the connector's scopes is refused (`invalid_scope`); a read token has no write tool |
| Writes to your state with the write scope only | the KV binding is wrapped per route and per tool: read tools only get a view that reads the state and writes the stored previews and the daily counter; only write tools (token carrying `longward.ecriture`) get the view that writes the state, its backups, attempts, markers and log; `/autorisations` writes the kill switch; the change page `/changement/<id>` only completes the metadata of an interrupted change (log, markers), never the state; every other route only reads. The OAuth keys (`grant:`, `token:`, `transaction:`) stay with the library |
| Nothing before sign-in | no public route writes to KV (tested on about fifty requests, valid and hostile) |
| Logs without data | one JSON line per event: tool name, duration, status, categories from closed lists; no amount, address, token or free text (tested) |
| No secret in the repository | the allowed e-mail and the cookie key are Wrangler secrets; the tests use fictional values only |
| No bank credentials, no trading, no SQL | no such tool exists; tools are a closed, typed list of store calculations and operations, and an unknown tool name is refused; the account number is neither read nor writable; buying or selling a position records it in Longward, without any order; no tool accepts a state supplied by the client: a restore brings back one of the connector's own backups |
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
the first call, the client opens the sign-in: Access, then the consent page,
where "Allow read and write" grants both scopes and "Allow read-only" the
first one.

- **Claude.ai** (web, desktop, mobile): Settings, Connectors, add a custom
  connector, paste the address, connect.
- **ChatGPT**: Settings, Apps and connectors, developer mode on, create,
  paste the address, OAuth.
- **Claude Code**: `claude mcp add --transport http longward <address>`, then
  `/mcp` in a session.
- **Codex**: `codex mcp add longward --url <address>`, then
  `codex mcp login longward`.

## Revoke access

**Writes only**: the connector's `/autorisations` page (Access sign-in).
"Suspend writes" blocks every preview and every application while reading
goes on; each grant can also be revoked there in one click.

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
  Workers. These free plans are the sizing target, within the limits shared
  with the app: the connector's KV writes (OAuth tokens: a few per sign-in
  and per hourly refresh; about a dozen per applied change) share the free
  quota of 1,000 writes a day with it, hence the limit of 40 previews a
  day.
- KV may return a version the app has just replaced, until its caches expire
  (60 seconds or more). Every read tool answer says `revision` and
  `enregistre_le`. The other way round, the relay (see Writes) keeps the app
  from saving over what the connector has just written.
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
npm test         # builds the core, then 271 tests: time zone, calculations, tools, state, generator, OAuth, writes, comparisons with the app's handlers, matrix, texts
npm run matrice  # rewrites MATRICE.md after a change to the operations or to the app's actions
```

The tests use fictional data only (`test/donnees/`) and a logged fake KV.
