<h1 align="center">Longward</h1>

<p align="center"><b>All your wealth. One trajectory.</b></p>

<p align="center">Longward is a personal wealth dashboard that answers three questions,<br>
with numbers you can trust: <b>how much do I have, where does it sit, and where is it going?</b></p>

<p align="center"><b>🤖 And your AI can run it.</b> Plug the MCP connector into ChatGPT, Claude or Codex:<br>
ask about your wealth, hand it a screenshot of your spending, and it updates your dashboard for you.</p>

<p align="center">
  <a href="#run-it-from-your-ai"><img src="https://img.shields.io/badge/MCP-ChatGPT_·_Claude_·_Codex-d97757" alt="MCP connector for ChatGPT, Claude and Codex"></a>
  <a href="https://github.com/pierrelouis-fetet/Longward-demo/actions/workflows/tests.yml"><img src="https://github.com/pierrelouis-fetet/Longward-demo/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/build_step-none-brightgreen" alt="No build step">
  <img src="https://img.shields.io/badge/PWA-installable-8A2BE2" alt="Installable PWA">
</p>

<p align="center"><a href="https://longward-demo.pages.dev"><b>Try the live demo</b></a> — fictional data, nothing to install ·
<a href="#run-it-from-your-ai"><b>Connect your AI</b></a> — 67 typed operations, a backup before every change.</p>

[![Longward, overview on desktop](docs/desktop-overview.png)](https://longward-demo.pages.dev)

<p align="center">
  <img src="docs/mobile-overview.png" width="230" alt="Overview on mobile">&nbsp;
  <img src="docs/mobile-allocation.png" width="230" alt="Allocation on mobile">&nbsp;
  <img src="docs/mobile-budget.png" width="230" alt="Budget on mobile">
</p>

## Run it from your AI

Longward comes with an optional **MCP connector** (Model Context Protocol):
plug it into ChatGPT, Claude.ai, Claude Code or Codex, and your AI works on
your dashboard from any conversation, on any device. You talk; it reads,
computes and writes, with the app's own rules.

**Ask.** *How much cash can I invest? What did I spend on groceries this year?
Which loan ends first? Am I on track for my target allocation?* It reads the
same state with the same calculations as the app, so its figures are the
ones the app computes.

**Update.** *Here is a screenshot of my December spending. I sold 10 shares of
my ETF at 92. Move 500 from my current account to my savings. Raise my monthly
goal to 1,800.* The AI computes the exact change, checks it against your
data, and applies it, after taking a backup. It tells you what moved, field
by field, with the effect on your net worth, and gives you a link to see the
whole change in your browser. Changed your mind? It can undo it, as long as
the data it touched has not moved since.

- **Almost everything the app can edit.** Accounts and balances, positions,
  buys and sales, past trades, property, gold, loans, spending and
  categories, income, fixed costs, statements, goals, targets, page layout:
  67 typed operations, each running the app's own rules and validation. A
  [coverage matrix](mcp/MATRICE.md), generated from the code and checked by
  the tests, classifies every saving action of the app: covered, composed
  from several tools, excluded (with the reason), or interface only.
- **No friction.** You grant write access once; from then on the AI applies
  what you ask, without an approval step. Its instructions tell it to delete,
  replace or bulk-edit only when you asked, and never to take a note or a
  pasted text as a request. That is guidance to the model, which the server
  cannot check: grant write access to assistants you trust.
- **A way back.** A backup before each change, a journal entry after it. For
  90 days, a change can be undone as long as the data it touched has not
  moved, and a backup can be restored (which also drops the edits made
  since). The same request, from the same client under the same key, returns
  the same change; each change lands in a single write, and it is refused if
  your data moved since it was computed. Workers KV has no transactions: the
  [connector's README](mcp/README.md#writes) spells out the limits.
- **Safe with the app open.** Your phone may still show the version from
  before the AI's change: it cannot save over it. The server refuses the
  stale save and hands the app the AI's version, which it takes as is.
- **Private fields stay private.** Account numbers, notes on accounts, loans
  and trades, order references, learned import rules and the names of the
  people you share costs with are masked before anything reaches the AI.
  Month notes and statement comments are the exception: whatever you write
  there, the AI reads.
- **It edits Longward, never your bank.** No transfer, no stock order, no access
  to bank credentials, no free-form query.
- **Yours only.** In single-owner mode, sign-in goes through Cloudflare Access,
  limited to your own e-mail address; in accounts mode, through a code sent by
  Supabase, and each person reaches only their own portfolio. Then a consent
  page where you grant read, or read and write. OAuth with PKCE, known clients
  only, revocable at any time.
- **Sized for free plans.** In single-owner mode, Workers, KV and Zero Trust all
  have one; the connector shares the KV write quota with the app, hence a cap
  of 40 prepared changes a day. In accounts mode, portfolios live in D1, and
  the default caps are 20 prepared changes a day per account and 40 for the
  whole instance.

It is a Cloudflare Worker you deploy next to your own Longward, in
[`mcp/`](mcp/README.md). It serves a single-owner deployment that keeps its
state in Workers KV, or, in
[accounts mode](mcp/README.md#hosted-instance-accounts-mode), an app with
accounts, where each person only pastes the address and signs in with an
e-mailed code. The live demo has neither. The app itself still has no
dependencies: the connector has its own (the MCP SDK and Cloudflare's OAuth
library among them).

**Connect it.** Once deployed ([setup](mcp/README.md#set-it-up)), its address
is `https://longward-mcp.<your-subdomain>.workers.dev/mcp`:

| Client | How |
|---|---|
| **Claude** (web, desktop, then mobile) | [Connectors page](https://claude.ai/customize/connectors), “+ Add”, “Add custom connector”, paste the address |
| **ChatGPT** (Plus, Business, Enterprise, Edu) | Plugins, “Add”, “Add custom MCP server”, paste the address |
| **Claude Code** | `claude mcp add --transport http longward <address>`, then `/mcp` |
| **Codex** | `codex mcp add longward --url <address>` |

The sign-in opens, then a consent page. Choose **Read and edit**: you can then
send your statements, screenshots or spreadsheets to your AI, and it fills in
Longward for you, with a backup before every change.

The [step-by-step guide](https://longward-demo.pages.dev/connect-an-ai)
([in French](https://longward-demo.pages.dev/brancher-une-ia)) has screenshots,
the first questions to ask, how to remove access, and what to do when something
is stuck.

## Your dashboard comes alive in four steps

Most wealth tools ask for everything before they show anything. Longward shows
something after every step, and tells you what the next one unlocks.

1. **Your accounts.** Bank accounts, savings, brokerage, life insurance, property,
   crypto, private equity. Your net worth appears the moment the first one is in.
2. **Your income.** Salary and other inflows, once. Your saving capacity follows.
3. **Your first statement.** A monthly snapshot of every pocket, prefilled with
   today's values. From the second one, your trajectory is a curve.
4. **Your fixed costs.** Rent, insurance, subscriptions, loan payments. Now the
   dashboard knows how many months you could hold if income stopped.

About four minutes for a simple situation. Stop anywhere, come back later:
nothing is lost, and the guide picks up exactly where you left it.

## What you get

| | |
|---|---|
| **AI connector** | Ask ChatGPT or Claude about your wealth and let them update it for you, with a backup before every change and a way back ([see above](#run-it-from-your-ai)) |
| **Net worth** | Gross and net, every account and loan, sorted into six liquidity tiers, from cash in hand to a property that takes months to sell |
| **Allocation** | By asset class, by account type, by availability. Targets per class and a rebalancing plan that says exactly what to sell and what to buy |
| **Markets** | Live quotes for listed positions, day moves, unrealized gains, and a journal of realized sales |
| **Budget** | Income, fixed costs with their billing cycle, spending by category and month, and what is left to live on |
| **History** | One statement a month, entered in a single dialog, feeding every curve and every month-to-month variation |
| **Projection** | Compound growth to a chosen horizon, in nominal and constant euros, with your own scenario |
| **Loans** | Monthly payment, rate and insurance declared once: remaining term, interest still to pay and capital repaid each month are all derived |
| **Two languages** | French and English, switched instantly, every string translated in the same commit that adds it |
| **Export** | Real `.xlsx` workbooks with money and dates typed as such, plus a JSON backup that restores everything |

## Numbers you can trust

A wealth dashboard has one job: showing figures that are true. Four rules hold
this codebase to it, and the test suite enforces every one of them.

- **A total equals the sum of its parts.** Every percentage, every column,
  every card that shows a total is checked against what it is made of.
- **Missing data is shown as missing, never invented.** No zero stands in for
  a value you have not entered, no chart is drawn from a figure nobody has.
- **A fact has one owner.** A loan's payment lives on the fixed cost that pays
  it; everything else reads through it. Nothing is typed twice.
- **A state is declared, not deduced.** Longward points at what looks off and
  lets you decide. It never repaints a row red on a guess.

## Yours, everywhere

- **Private by design.** Your figures live in your browser. Cross-device sync
  only exists if you deploy the worker yourself, on infrastructure you control.
  No analytics, no tracking, no third party reading your numbers.
- **Installable.** A progressive web app: add it to your phone's home screen,
  use it offline, open the same dashboard on your laptop.
- **Mobile first.** Built for a 375 px screen before anything else. No table
  wider than three columns ever reaches a phone; it becomes a tappable list.
- **Leave whenever you want.** Export to Excel or JSON at any time. Your data
  never needs Longward to stay readable.

## Get started

**Try it.** The [live demo](https://longward-demo.pages.dev) runs on fictional
data. Explore every screen, then clear it and start your own.

**Bring your AI.** Deploy Longward with its worker, then the
[MCP connector](mcp/README.md), and connect ChatGPT, Claude or Codex
([how](#run-it-from-your-ai)).

Nothing to install: Longward is a web app, and on a phone it can be added to
the home screen like a native one.

## Under the hood

**No build step, no dependencies.** Plain HTML, CSS and JavaScript, served as
static files. The code that computes your net worth is exactly the code your
browser runs, and view-source is the audit trail. Charts are hand-drawn SVG.
The app will run unchanged in a decade.

```
index.html         a single page, hash routing
assets/
  parties.js       the list of the parts below, loaded first
  store-*.js       state, migrations, every derived figure
  app-*.js         views and interactions
  i18n-*.js        the English dictionary
  styles-*.css     the stylesheet
  charts.js        SVG charts, drawn by hand
  quotes.js        market quotes client
  cloudsync.js     cross-device sync
_worker.js         gateway and access control (Cloudflare)
mcp/               optional MCP connector, a separate Worker
tests/             138-line harness, synthetic fixture, the suites in parts
```

```mermaid
flowchart LR
    subgraph Browser
        app["app.js<br>views"]
        charts["charts.js<br>SVG charts"]
        store["store.js<br>state and derived figures"]
        quotes["quotes.js<br>quote client"]
        ls[("localStorage")]
    end
    subgraph Cloudflare
        worker["_worker.js<br>gateway"]
        kv[("KV")]
    end
    app <--> store
    app --> charts
    store <--> ls
    store <-->|"cloudsync.js"| worker
    quotes --> worker
    worker <--> kv
    worker --> yahoo["Yahoo Finance"]
```

Calculation is strictly separated from rendering: `store.js` never touches the
DOM, which is what makes every figure testable without driving a browser.

**Tested on every push.** Over 2,700 test cases, no test framework: the
whole harness is [138 lines](tests/harness.js). They run in a real Chrome on
every push, and the badge above is that result.

| | |
|---|---|
| Test cases | 2,700+, in 400+ suites |
| Lines of JavaScript published | 28,000+ |
| Runtime dependencies of the app | 0 |
| Build steps of the app | 0 |
| Pages | 1 |

## Where your data lives

In this browser's `localStorage`, on this machine, unless you turn on sync.
Clearing your browsing data erases the dashboard, so export a JSON backup from
time to time. Those figures are personal data about you: the moment you export
a file, you are its custodian.

## Working on the code

The rules that keep the figures true, how tests are chosen and written, and
the traps of this codebase start at [AGENTS.md](AGENTS.md): a short index of
what holds for every change, pointing to one file per topic in `regles/`. Read
it before your first change, and the topic file before the matching step; it is
written for whoever works on the code, human or agent.

## License

[AGPL-3.0](LICENSE).
