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

What the test suite covers, and what it does not: Cloudflare Access,
Supabase, the clients' CIMD documents and KV are simulated, and D1 runs on
SQLite. The Access sign-in page, the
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
  password: `state:default`). For an app with accounts, which keeps each
  portfolio in D1, see
  [Hosted instance](#hosted-instance-accounts-mode).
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
| `get_sync_status` | revision and date of the state read, formats, migration, and whether this connection can write (open, suspended or closed) |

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
only, unless it runs in accounts mode (below). Before moving a single-owner
app to D1 or to per-user keys, suspend writes on `/autorisations`, and adapt
the connector before resuming them.

## Security

| Requirement | How |
|---|---|
| Owner only | Cloudflare Access proves the identity; the Worker checks the OIDC ID token (RS256 signature against the Access JWKS, issuer, audience, `azp`, nonce, age, `exp`, `nbf`, subject, exact e-mail, `email_verified` when present) and, when present, the `iss` parameter of the redirect (RFC 9207) before any authorization |
| Strict OAuth | `@cloudflare/workers-oauth-provider`: PKCE S256 required, public clients only, `iss` on every redirect, one-hour access tokens, refresh for 30 days from sign-in, revocation; no dynamic client registration (`/register` answers 404) |
| Known clients only | CIMD client documents from `claude.ai` and `chatgpt.com`, on a closed list of paths, each with a closed list of redirect addresses (Anthropic, OpenAI or loopback); any other `client_id` is refused without being fetched |
| Explicit consent | a page served after the sign-in, naming the client (from the address of its document, never from a text it sends) and where it returns to, and saying up front what each choice allows, with a CSP, `frame-ancestors 'none'`, `Origin` and `Sec-Fetch-Site` checks, bound to the browser that signed in, consumed on first use (a read then a delete in KV: see the limits below) |
| Separate read and write | scopes `longward.lecture` and `longward.ecriture`; you choose at consent: "Read only" grants read, "Read and edit" both, whatever the client asked; a request naming no scope is announced as read access; an explicit list with none of the connector's scopes is refused (`invalid_scope`); a read token has no write tool |
| Writes to your state with the write scope only | the KV binding is wrapped per route and per tool: read tools only get a view that reads the state and writes the stored previews and the daily counter; only write tools (token carrying `longward.ecriture`) get the view that writes the state, its backups, attempts, markers and log; `/autorisations` writes the kill switch; the change page `/changement/<id>` only completes the metadata of an interrupted change (log, markers), never the state; every other route only reads. The OAuth keys (`grant:`, `token:`, `transaction:`) stay with the library |
| Nothing before sign-in | no public route writes to KV (tested on about fifty requests, valid and hostile) |
| Logs without data | one JSON line per event: tool name, duration, status, categories from closed lists; no amount, address, token or free text (tested) |
| No secret in the repository | the allowed e-mail and the cookie key are Wrangler secrets; the tests use fictional values only |
| No bank credentials, no trading, no SQL | no such tool exists; tools are a closed, typed list of store calculations and operations, and an unknown tool name is refused; the account number is neither read nor writable; buying or selling a position records it in Longward, without any order; no tool accepts a state supplied by the client: a restore brings back one of the connector's own backups |
| Not exposed | without a token, `/mcp` answers 401; only a document opened in a browser (`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, HTML expected, no MCP header) is taken to the help page `/`; the app does not serve the `mcp/` folder |

Anthropic does not publish the CIMD address of claude.ai (only Claude
Code's, and the redirect `https://claude.ai/api/mcp/auth_callback`). On
`claude.ai` the connector therefore accepts a single lowercase segment under
`/oauth/`; the redirect address stays closed.

## Set it up

You need a terminal, a Cloudflare account, and your Longward app already online
(Pages and KV, single person). From `mcp/`:

```sh
npm ci
npm run installer
npm run verifier
```

The installer shows what it understood and asks before writing anything. It
reads your app's production configuration (the KV namespace bound as `WEALTH`,
and no other), makes a first, closed upload (404 everywhere) to learn the
Worker's address, walks you through the Access application (a single address to
copy back, checked at once), sets the secrets, uploads, then checks the help
page, the metadata, the 401 and the way to Access.

- **Run it again** to update the connector, or to pick up after an interruption:
  what is done is read back, and the secrets stay.
- **Its marker**, the KV key `mcp:installation`, ties together the account, the
  Worker, the namespace and a fingerprint of the state key, and carries an
  identifier the Worker carries too (the `INSTALLATION` variable). A Worker of
  the same name without that identifier, a marker that differs, or another
  connector's data stop everything, with nothing written.
- **Settings** go to `wrangler.local.jsonc` (ignored by git, no secret). Where
  this README says `--config wrangler.jsonc`, use `--config
  wrangler.local.jsonc`.
- **Options**: `node scripts/installer.mjs --reprendre` (from another folder or
  computer), `--nom` (another Worker name), `--access` (redo the Access
  settings), `--langue fr`.
- **To cut everything**: `npm run couper` closes the Worker (404 everywhere,
  without deleting it), removes the allowed address, clears the grants, tokens
  and sign-ins in progress, and waits until that is effective. Your app and its
  data do not change. "Revoke access" below is the procedure by hand, for a
  connector set up in `wrangler.jsonc`.
- **To change the allowed address**: `npm run couper`, the new address in the
  Allow policy of the Access application, then `npm run installer`, which asks
  for it. Access granted under the old one would stay valid otherwise.
- **Cloudflare asks for a payment method** when you sign up for Zero Trust, even
  on the free plan, without charging it.
- What it cannot check: the Access policy and the client secret. The first
  sign-in from an AI tests them; if it fails, use `--access`.

### By hand

1. **A Cloudflare Access for SaaS application**, in Cloudflare Zero Trust
   (free up to 50 users): protocol OIDC, redirect URL
   `https://longward-mcp.<your-subdomain>.workers.dev/callback`, PKCE on,
   scopes `openid email`, an Allow policy limited to your own e-mail address.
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

   A third one, `ACCESS_CLIENT_SECRET`, holds the client secret of the Access
   application, unless it allows PKCE without one.

## Connect a client

The address is `https://longward-mcp.<your-subdomain>.workers.dev/mcp`. On
the first call, the client opens the sign-in: Access, then the consent page.
"Read and edit" is the recommended choice: you can then send your statements,
screenshots or spreadsheets to your AI, and it fills in Longward for you. "Read
only" grants reading alone.

- **Claude** (web, desktop, then mobile): [Connectors
  page](https://claude.ai/customize/connectors), "+ Add", "Add custom
  connector", paste the address, "Continue", "Add", then "Connect". A free
  account accepts a single custom connector.
- **ChatGPT** (website): "Plugins", "Add" (or "+"), "Add custom MCP server",
  the address under "Connection", OAuth, "Create as a plugin", then install it.
  OpenAI's help lists Business, Enterprise and Edu; it was also tried
  successfully on a Plus account in December 2026. Free accounts: not checked.
- **Claude Code**: `claude mcp add --transport http longward <address>`, then
  `/mcp` in a session.
- **Codex**: `codex mcp add longward --url <address>`; if the sign-in does not
  open, `codex mcp login longward`.

The guide for the people you invite, with screenshots, is served by the app:
`connect-an-ai.html`, and `brancher-une-ia.html` in French.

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

## Hosted instance (accounts mode)

A second way to serve the same code: **one instance for several people**,
where each person only pastes the connector's address into their client. It
relies on the app's own accounts (one-time e-mail code from Supabase,
portfolio in D1), not on Cloudflare Access. `UTILISATEURS = "comptes"` turns
it on; without that variable nothing in this section applies, and a
single-owner instance keeps its keys, its tokens and its behaviour (a test
pins them).

`wrangler.beta.jsonc` is a template: its `<...>` values are to be filled in.

### What separates two accounts

| | How |
|---|---|
| Identity | the Supabase identifier, the one of the app's `users` row; the address is only used to sign in |
| Portfolio | the account's `portfolios` row in D1, read and written under the app's protocol: a revision replaced in the meantime is not replaced again |
| Connector keys | in a KV namespace of its own, all under `u:<account>:<generation>:` (changes, log, backups, suspension); the current state is never there |
| Grants | `grant:<account>:…` and `token:<account>:…` |
| Access | read again in D1 at each tool call, each token refresh and each page, and once more inside the statement that writes |
| Generation | a random value drawn at registration, carried by tokens, sessions, KV keys and daily slots: after an erasure, nothing granted or stored before comes back, even if a key reappears |

A change, a backup or a grant of another account behaves exactly as if it did
not exist. A database that does not answer never opens an access and never
revokes one: at the door (`/mcp`, `/token`, the pages) it gives a 503; during
a tool call, a tool error.

### Sign-in

The client opens the connector's sign-in page: address, code received by
e-mail, then consent. The consent page shows the address of the signed-in
account and says that the host can technically read the data. The connector
never creates a Supabase account: an unknown address gets the same page as a
known one.

An invited person who connects their AI before ever opening the app finds their
space created for them, empty, when their code is accepted
(`src/etat-vierge.js`, `creerEspace` in `src/comptes.js`). It is only created
from an AI's sign-in, never from `/autorisations`, and never touches an existing
portfolio, an address already taken, an account cut off or being erased, or a
space emptied on purpose. It carries `meta.creePar`, which the first recorded
decision removes, in the app as in the connector: as long as the mark is there,
something typed in the app and not sent yet goes first.

The limits are the app's, on the same counters (`auth_throttle`): 3 codes per
address and 10 attempts per quarter of an hour, 12 requests per IP address and
per hour. "Send a new code" (`/connexion/renvoyer`) goes through the same
limits, to the address the sign-in already carries. The Turnstile anti-bot
check is optional: both of its keys, or neither; when it is on, a new code goes
back through the address page, the only one that carries the check.

### Configuration

In `wrangler.beta.jsonc`: `UTILISATEURS`, `URL_MCP`, `URL_APP`,
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `QUOTA_COMPTE_JOUR` (20),
`QUOTA_GLOBAL_JOUR` (40), and `TURNSTILE_SITE_KEY` if needed. Secrets:
`CLE_COOKIE`, and `TURNSTILE_SECRET_KEY` with Turnstile. In the **app's** own
settings, `URL_MCP` with the same value: its guide then shows the link with a
"Copy" button, instead of sending people back to their invitation.
`SUPABASE_PUBLISHABLE_KEY` is the publishable key (`sb_publishable_…`, or the
older token with the `anon` role). A secret key in its place, a
`SUPABASE_SERVICE_ROLE_KEY` setting, or a single-owner setting (`ETAT_CLE`,
`EMAIL_AUTORISE`, `ACCESS_…`), even empty, closes every route with a 503: a
mixed configuration serves nothing.

`npm run deployer:beta` starts with `scripts/verifier-beta.mjs`, which refuses
a forgotten value, an identifier shared with `wrangler.jsonc`, a purge that is
not hourly, a Supabase key that is not publishable, and a D1 database that is
not the one of the app **in the same tree**, whose `wrangler.json` must be
named `longward-beta`. The names `longward-beta` and `longward-beta-mcp` are
fixed there: to host under other names, change them in the script too.

### First deployment

1. The app in service with its accounts, at the version of this tree, and a
   real code that arrives by e-mail. Sign-ups closed in Supabase as long as
   the instance is by invitation.
2. `npx wrangler login` on the Cloudflare account **that holds the app's D1
   database**: a D1 binding does not cross accounts. Copy its ID
   (`npx wrangler whoami`) into `account_id`, in `wrangler.beta.jsonc`.
3. A new KV namespace, whose ID is copied twice into `wrangler.beta.jsonc`.
   `--jurisdiction eu` keeps its durable storage in the European Union, as the
   privacy pages say; it is set at creation and cannot be changed later:

   ```sh
   npx wrangler kv namespace create longward-beta-mcp --jurisdiction eu --config wrangler.beta.jsonc
   ```

4. The connector's tables, after the app's `schema.sql` (running the file
   again has no effect):

   ```sh
   npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --file schema-beta.sql
   ```

5. The tests, then the Worker; as long as the secret is missing, everything
   answers 503:

   ```sh
   npm run deployer:beta
   node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))" | npx wrangler secret put CLE_COOKIE --config wrangler.beta.jsonc
   ```

6. Before inviting anyone, with **two test accounts**: read, write and undo on
   each; check that `get_change_status` cannot find a change of the other one.
   Then delete one of the two in the app: its access ends at once; on the next
   run its row in `mcp_comptes` carries a `purge_passage_le`; and once that row
   is gone, nothing is left under `u:<account>:`, `grant:<account>:` and
   `token:<account>:`. How long it takes depends on the number of keys: 35
   deletions per hour, then two empty runs.

### Suspend, reset, remove

Three distinct actions, in SQL. Replace `<adresse>` with the address, in
lower case; the command must report one changed row. For an account already
deleted from the app, the `users` row is gone: target its identifier in
`mcp_comptes`.

- **Suspend**, reversible. No call goes through any more, at once; the backups
  stay. A client that tries to refresh its token during the suspension loses
  its grant and will have to sign in again; a client that tried nothing gets
  its access back. Suspend, then lift:

  ```sh
  npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --command "INSERT INTO mcp_comptes (id, generation, inscrit_le, coupe_le) SELECT id, lower(hex(randomblob(16))), unixepoch(), unixepoch() FROM users WHERE email = '<adresse>' ON CONFLICT (id) DO UPDATE SET coupe_le = unixepoch()"
  ```

  ```sh
  npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --command "UPDATE mcp_comptes SET coupe_le = NULL WHERE a_purger_le IS NULL AND purgee_le IS NULL AND id = (SELECT id FROM users WHERE email = '<adresse>')"
  ```

- **Reset**: everything the connector keeps for this account is erased
  (grants, changes, log, backups); the portfolio stays. The person signs in
  again once the erasure is over, with a new consent. No changed row: they
  never signed in to the connector, or their erasure is already under way.

  ```sh
  npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --command "UPDATE mcp_comptes SET a_purger_le = unixepoch() WHERE a_purger_le IS NULL AND id = (SELECT id FROM users WHERE email = '<adresse>')"
  ```

  On a **suspended** account, a reset erases without reopening: that is a
  removal. Lift the suspension first if the person may come back.

- **Remove for good**: everything is erased, and the row stays to refuse any
  new registration under this identifier, even if the person never signed in.
  Running it again on a finished removal has no effect.

  ```sh
  npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --command "INSERT INTO mcp_comptes (id, generation, inscrit_le, coupe_le, a_purger_le) SELECT id, lower(hex(randomblob(16))), unixepoch(), unixepoch(), unixepoch() FROM users WHERE email = '<adresse>' ON CONFLICT (id) DO UPDATE SET coupe_le = IFNULL(coupe_le, unixepoch()), a_purger_le = IFNULL(a_purger_le, unixepoch())"
  ```

  A removal applies to the identifier, not to the address. **Do not create a
  new Supabase account for someone you removed**: it would have a new
  identifier, which nothing blocks, and the app would hand it the portfolio of
  that address. To go back on a finished removal, set `coupe_le` to `NULL`:
  the row disappears on the next run, and the person registers again.

### Deleting an account

Deleting an account in the app ends the connector's access at once (an SQL
trigger in `schema-beta.sql`) and queues its KV keys for erasure. An hourly run
works through the queue until confirmed, depending on the volume, on the
accounts waiting and on the host's limits: 35 deletions per run, shared between
five accounts at most (the least recently visited first), and a closing on the
second empty run, at least 55 minutes after the first. The counting rows
(`mcp_reservations`: identifiers and fingerprints, no amount) stay for their
UTC day and the two days after, then go on the next run. Reopened in the
meantime, the account waits for the end of the erasure before it can sign in.
An account whose Supabase identifier changes follows the same rule: the old one
is erased, the new one starts from scratch in the connector, and the portfolio
follows through the app.

An erasure open for more than seven days leaves a `purge_en_retard` line in
the Worker's log on each run that reaches it, even when the erasure fails. To
list them:

```sh
npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --command "SELECT id, datetime(a_purger_le, 'unixepoch') AS depuis, datetime(purge_passage_le, 'unixepoch') AS dernier_passage FROM mcp_comptes WHERE purgee_le IS NULL AND a_purger_le < unixepoch() - 7 * 86400"
```

### Limits to watch

- **The day**: 20 previews per account and 40 for the instance, reserved in D1
  with no possible overrun, even in parallel. One slot pays for one change:
  the same request under the same idempotency key returns that change. The
  slots of a reset or deleted account still count. The instance's total runs
  on the UTC day, the one of KV's free quota (1,000 writes); an account's, on
  the Paris day.
- **KV storage** (1 GB on the free plan): each change keeps a copy of the state
  for 90 days. Forty changes a day on a 200 KB state reach about 720 MB. At
  700 MB, lower the caps or move to a paid plan, before backups, and therefore
  writes, are refused.
- **The size of a state**: 1,900,000 bytes, the app's own limit in D1; a change
  that would exceed it is refused at the preview.
- **Uncertain outcome**: D1 compares and writes in one go, but an answer can be
  lost. The connector then reads the state again, and answers `incertain` when
  that does not settle it, as in single-owner mode.
- **The cookie key**: replacing it signs out the pages and changes the aliases
  of the people you share costs with, for every account; neither the tokens
  nor the idempotency keys depend on it.

### What only a real deployment can check

Sending and receiving the code, each client's own flow, Turnstile under the
page's security policy (`Referrer-Policy: same-origin`), the CPU time on
Workers, the scheduled run. Cloudflare's local engines (D1 and KV) have already
played a sign-in, a change, its undo, the caps, a deletion and an erasure.

## Develop and test

```sh
npm ci
npm test         # builds the core, then 426 tests: time zone, calculations, tools, state, generator, OAuth, writes, accounts mode, guided setup, comparisons with the app's handlers, matrix, texts
npm run matrice  # rewrites MATRICE.md after a change to the operations or to the app's actions
```

The tests use fictional data only (`test/donnees/`) and a logged fake KV.
