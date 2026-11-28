# Arno plan

This document is Arno's core product plan and decision authority: product scope, stack choices,
architecture rules, what is built, open questions, and shipped criteria. For the complete
documentation map and subsystem owners, see [`docs/README.md`](../README.md). If another document
disagrees with `plan.md`, `plan.md` wins and the other document is stale.

## 1. The product

Arno is a self-hosted, open-source personal finance agent that holds your complete financial
picture—accounts, cards, obligations, goals, and people you owe—and answers any question the data
supports, including whether you can afford a purchase and what it costs.

"Can I afford this?" was the initial spark, not the scope boundary. The following table summarizes
the product's positioning:

| Question | Decision |
|---|---|
| Who uses it? | One person for each instance; others self-host their own copy |
| Where does it run? | Any x86-64 Docker host (laptop, mini PC, or VPS), reached over a private Tailscale network and never exposed to the public internet |
| What is its main interface? | Agent-first web app (PWA) with read-only financial panels around it; CLI for host administration and development |
| Which country is supported? | India-first; all country-specific logic lives in `src/arno/india/` |
| What license applies? | MIT for Arno application code; permissive dependencies only (no GPL, AGPL, SSPL, or Elastic code in the shipped image) |

**Done is:** Arno holds the owner's complete financial picture, answers any supported question with
computed tradeoffs, warns before cash flow turns, measures its forecasts against actual outcomes,
survives four weeks of daily use without falling back to mental math or a spreadsheet, and is
installed by a second person from the documentation alone.

---

## 2. Scope

The following sections define what Arno includes, what it leaves out, its non-functional targets,
and its operating constraints.

### The principle

**"Answers any question" is a property of the tool surface, not a feature list.** A small set of
orthogonal tools over complete ledger data composes into an unbounded question space. Scope is
governed by the data model and tool contracts in [`specs/data-and-engine.md`](specs/data-and-engine.md)
and [`specs/tools.md`](specs/tools.md).

### What Arno knows

The following table records each domain area in the ledger:

| Area | Scope |
|---|---|
| Accounts | Multiple bank accounts, credit cards (statement and due cycles, credit limit, finance and EMI terms), cash, wallets, loans, and hand-updated asset accounts |
| Income | Fixed salary, variable or freelance income (expected versus confirmed), bonuses, and one-offs |
| Obligations | Rent, EMIs, subscriptions, insurance, family transfers, and card installment plans |
| Goals | Goals with target amounts, deadlines, priority, fenced savings, and contribution plans |
| Floor | A fixed balance threshold that the projection must not cross |
| People | Splits, lending, borrowing, and reimbursements modeled as ledger balances |
| Investments | Asset accounts with hand-updated balances (EPF, FD, PPF, NPS, gold, funds); statement-driven net worth stays parked |
| Categories | Editable defaults with a reducible flag and learned merchant-to-category rules; rules always win over model categorization, and payee corrections can apply retroactively |
| Memory | Agent-managed typed memories (`preference`, `fact`, or `rule`), keyed by `(kind, subject)` so updates replace active entries while keeping history in `undo_log`; never holds balances owned by the ledger |
| Currency | One configurable base currency for each instance; foreign purchases are recorded at the charged amount |
| Conversations | Persistent, searchable chat threads where every ledger write links back to the message that caused it |

### How data enters

Day-to-day capture uses chat, voice notes, and photos. Monthly statement imports reconcile what
daily capture missed.

1. **Chat:** Text in English, Hindi, or Hinglish. Initial setup also runs through chat, walking
   through accounts, income, obligations, goals, and the floor.
2. **Voice notes:** Push-to-talk audio sent through speech-to-text into the chat path.
3. **Photos:** Receipts, UPI payment screenshots, bank-app transaction lists, bills, or charts
   attach directly to chat turns for the main agent to read natively. A statement page photo can
   still be imported. On Android, the installed PWA
   acts as a share target.
4. **Statement imports:** PDF, spreadsheet, or text statements (including password-protected files)
   uploaded on the Imports page, or attached in chat and imported only when the agent judges the
   file a statement. The import card reconciles rows against the ledger and commits only after user
   review. Each upload extracts itself with a sandbox script or, for scans, vision
   ([`specs/import.md`](specs/import.md#extraction)).

**Balances update only from committed statements or explicit statements of balance.** Arno never
nags for balances and always reports how old its figures are.

**One record represents each real money movement, regardless of capture path.** Certain matches
merge on import; uncertain matches wait on the import review screen.

**Useful from the first conversation.** A spoken snapshot of balances, card dues, and salary day is
enough for answers and affordability verdicts on day one.

### What Arno answers and does

- **Ledger queries:** A read-only `run_query(sql)` running as `agent_ro` over the ledger views.
- **Multistep modeling:** For arithmetic beyond SQL and the projection, the agent writes a short
  Python script (`run_python`) that runs in the isolated `sandbox` service and states only what
  the script prints.
- **Web search and fetch:** The model's native tools when supported, otherwise local DDGS search
  and URL fetching, for current rates and rules. Replies cite search sources as `[n]`.
- **Affordability:** Computed in code as `yes`, `yes-but`, or `no` from 2,048 seeded daily
  scenarios. Scheduled events are exact and variable spend is resampled from history. A `yes`
  requires at least a 90% probability of staying above the floor and at least a 99% probability of
  meeting every obligation. A `yes-but` requires a same-date plan (card or EMI, delayed goal
  contribution, or reducible-category cut); a wait-only date remains `no`.
- **Decision tools:** Safe-to-spend (the largest cash payment that still passes the `yes` test),
  multi-event what-ifs (up to 12 dated hypothetical changes, with runway in days), loan and
  credit-card payoff analysis at the stored or stated rate (never an assumed one), and
  server-computed recaps whose figures link to ledger rows ([`specs/data-and-engine.md`](specs/data-and-engine.md)).
- **Citations:** Every answer figure links to the ledger rows, schedules, or tool outputs behind it.
- **Proactive monitoring:** Fixed-code jobs generate bill, EMI, and card-due reminders, projection
  risk warnings, and recurring-charge or price-change proposals into the inbox and an optional
  webhook, and a default weekly briefing question runs the agent. The code-run alerts work even
  when the LLM is unavailable.
- **User-scheduled questions:** Read-only prompts run on your schedule with a per-run request limit
  and deliver answers to the inbox.
- **Write discipline:** Everyday chat writes, photos, and memory saves land immediately with an
  inline undo card. Statement imports wait for the review screen. Wide or account-wide writes
  (bulk category rules, archiving, settings) require a tap on a confirm card (rule 2 in §4).
- **Spending definition:** Spending measures consumption only. Own-account transfers (including card
  bill payments), lending, settlements, reimbursements, and savings or investment outflows do not
  count as spending; refunds offset the purchases they reverse.
- **Advice and action boundaries:** Arno states facts and tradeoffs only. It never moves money and
  never recommends investments or financial products.

### Deliberately out of scope

The following capabilities are parked with explicit revisit triggers in
[`planning/parked.md`](planning/parked.md): chat-app bridges (Signal, Telegram, WhatsApp), native
Android app, real-time voice conversation, editable financial panels, SMS and email autocapture,
balance nudges, receipt line items, statement-driven investment net
worth, broker APIs, tax engine, category budgets, multicurrency, multiuser households, per-account
projections, extra briefings (daily, monthly, payday), anomaly detection, dedicated AI gateway,
public-internet hosting, Tailscale-identity setup, encryption inside Postgres, locale-pack
interface, arm64 images, egress proxy, external job library, MCP server, direct Claude Agent SDK
subscription runtime, hidden semantic memory extraction.

Promote a parked item only when its absence causes Arno to answer incorrectly or miss a warning.

### Non-functional requirements

The following table states the non-functional targets:

| Requirement | Target |
|---|---|
| Scale | One user for each instance; see [scale assumptions](architecture.md#scale-assumptions) |
| Latency | Backend trace targets are about 2 s to first streamed output, about 5 s for a single-lookup answer, and about 15 s for a multistep what-if on a cloud model (measured latency is tracked in [`completion-checklist.md`](completion-checklist.md)) |
| Portability | `docker compose up` on any x86-64 Linux host, Docker Desktop, or VPS |
| Autonomy | The agent starts no write on its own except saving visible, undoable memories, and never moves money |
| Durability | Daily encrypted `pg_dump` through restic, run inside the API, with off-site targets and a verified `arno restore` drill |
| Security | Private Tailscale network only, Tailscale identity or passphrase login, encrypted host disk, encrypted off-site backups, environment variables for deployment secrets, and an isolated `sandbox` service for model-written Python |
| Privacy | Per-role provider switch; inference requests, web searches and fetches, encrypted backups, and the optional notification webhook leave the host |
| Honesty | Tools distinguish zero from unknown and report data age, coverage gaps, and source IDs |
| Measured quality | The agent eval suite with `pass^3` grading ([success measures](architecture.md#success-measures)) |

### Constraints

One maintainer at 15–20 hours a week; India-first (paise, UPI, Indian statement layouts, Hinglish,
bank holidays); no bank APIs, because India's Account Aggregator network serves regulated
institutions only ([Sahamati](https://sahamati.org.in/financial-information-user-fiu)); permissive
licenses only; modest hardware, with inference spend logged and capped daily.

---

## 3. Stack

Arno buys commodity infrastructure and builds only the financial core.

### Build versus buy

The following table records the build-versus-buy decision for each component:

| Component | Decision | Rationale |
|---|---|---|
| Agent loop, tool calling, streaming | Buy: PydanticAI | Plain `Agent` with a few capabilities, native tool approval, Vercel AI protocol adapter, and provider switching ([`specs/harness.md`](specs/harness.md)) |
| Speech-to-text | Buy: OpenAI-compatible STT endpoint | Cloud API, or any self-hosted OpenAI-compatible server you run yourself (`STT_BASE_URL`); no bundled server |
| Scanned statement OCR | Buy: LiteParse with OCRia-nano-1 in the sandbox | A textless page has nothing for the PDF text reader to extract. Local OCR avoids image token charges on readable scans. The agent can use vision when OCR fails ([`specs/import.md`](specs/import.md#extraction)) |
| Statement file readers | Buy: `pypdfium2`, `python-calamine`, `msoffcrypto-tool`, `olefile` | One reader library for each format ([`specs/import.md`](specs/import.md)) |
| Statement layout parsing | Direct extraction, no saved parsers | The main agent writes a sandbox script for spreadsheets, text, digital PDFs, and OCR text; it can read scanned pages with vision when OCR fails. The host checks every result before review ([`specs/import.md`](specs/import.md#extraction)) |
| Private HTTPS access | Buy: Tailscale (`tailscale serve`) | End-to-end encrypted tailnet access with zero public exposure |
| Off-site backups | Buy: restic (with rclone) | Encrypted, deduplicated backups to S3-compatible or cloud targets |
| Agent evaluations | Buy: `pydantic_evals` | Runs the production agent directly against cloned test databases |
| Observability | Buy: Arize Phoenix + stock OpenTelemetry SDK | FastAPI, asyncpg, and PydanticAI spans export over OTLP/HTTP to stock Phoenix on SQLite (`--profile obs`, off by default); no custom span, exporter, or replay code ([`operations/observability.md`](operations/observability.md)) |
| Model cost | Build: `llm_usage` table + one shared daily cap | One row per model response, priced by `genai-prices` through PydanticAI; $20 a day shared by every role, reset at midnight IST; unpriced models count as $0. Replaces the spend ledger, cost journal, pricing and metering modules, and per-run budgets ([`specs/cost-tracking.md`](specs/cost-tracking.md)) |
| Model-written Python | Build: isolated `sandbox` service | Stateless container on an internal network with no internet or database route, read-only, resource-capped, and given no secrets; `api` reaches it at `ARNO_SANDBOX_URL` through `run_python` |
| Web search and fetch | Buy: model-native tools, else local fallbacks | DDGS search and URL fetching need no search API key ([`specs/tools.md`](specs/tools.md#web_search)) |
| Double-entry ledger core | Build: `movements` and `movement_legs` | Each leg moves a positive amount between two different accounts, so the ledger is zero-sum by `CHECK` constraint and a balance is a sum of legs; corrections edit in place and `undo_log` snapshots make every write undoable |
| Ledger mapping, projection engine, patterns | Build | Core product differentiator ([`specs/data-and-engine.md`](specs/data-and-engine.md)) |

### Technology choices

The following table records the stack for each layer:

| Layer | Choice | Rationale |
|---|---|---|
| API server | FastAPI + Uvicorn | Pydantic-native OpenAPI contracts; also serves the static web build |
| Backend language | Python 3.14 (`uv`) | Primary ecosystem for PydanticAI and numerical tooling |
| Agent framework | PydanticAI | Native approvals, caching, history processors, fallback, and web search |
| Type checking | Pyrefly (`strict` preset, zero warnings) | Native Pydantic understanding and per-path strictness ([`operations/typing.md`](operations/typing.md)) |
| Database | PostgreSQL 18 (pinned) | Enforces the `agent_ro` read-only role and 2-second timeout natively; supports real date/numeric types and `pgvector` if needed |
| Engine arithmetic | NumPy (integer arrays) | Vectorized 2,048-scenario integer kernel; BSD-3-Clause |
| Data access | Plain SQL over `asyncpg` with one standard pool per event loop (1 to 20 connections) | Schema stays transparent for `run_query`; a standard pool recovers from dropped connections without custom code ([`specs/platform.md`](specs/platform.md#database-connections-and-integrity)) |
| Migrations | Numbered `.sql` files + `schema_version` table | Plain transactional SQL with recorded checksums; `0001_baseline.sql` squashes the earlier 50, and the migrator refuses a pre-baseline database ([legacy upgrades](operations/legacy-upgrades.md#move-to-the-baseline-schema)) |
| Background work | Minute loop and `spawn` in the API process; state on the rows the work touches | Zero broker overhead; state persists in every `pg_dump` |
| Web interface | Vite, React, `@assistant-ui/*`, `radix-ui`, Tailwind CSS 4, Motion, Recharts, React Flow | Static build served by FastAPI under a strict content security policy ([`specs/web-interface.md`](specs/web-interface.md), [`DESIGN.md`](../../DESIGN.md)) |
| Deployment | Docker Compose (`db`, `api`, `sandbox`; optional `local-llm` and `obs`) | Single host deployment; loopback-only ports behind Tailscale |
| License | MIT (application code) | Stock Phoenix (`obs` profile) carries Elastic License 2.0 outside the Arno image; direct dependencies are checked by hand against the permissive-only rule |

### Provider switch and inference accounting

Every model role (`CHAT`, `VISION`, `STT`, and optional `CHAT_FALLBACK`) uses environment
variables for endpoint, model ID, and provider. A chat role without a base URL names a PydanticAI
model string (`google:gemini-3.8-flash`), and PydanticAI picks the adapter, endpoint, and key
variable; an endpoint PydanticAI has no name for, such as OpenCode Go or Ollama, keeps a base
URL. Categorizing runs through the `CHAT` role. Exact
dated model IDs are pinned rather than floating aliases, and model changes re-run the eval suite.

Local models (such as Ollama) use the same code path, and the eval suite measures them. Cost
accounting uses native PydanticAI usage and `genai-prices`. A core `Hooks` capability writes one
`llm_usage` row per model response and enforces one shared daily cap; a model the catalog cannot
price counts as $0 ([`specs/cost-tracking.md`](specs/cost-tracking.md)).

---

## 4. Architecture

One FastAPI process serves the static web app, REST endpoints, chat stream, and background job loop
over one PostgreSQL database. Every client—web PWA, CLI, or a future mobile app—speaks to the same
API. For the full architecture, control model, and diagrams, see
[`architecture.md`](architecture.md).

```text
Browser / PWA ──┐                          [API process] ────────────> LLM endpoints (chat, vision, STT)
CLI (on host) ──┴── HTTPS over tailnet ──>   FastAPI: static web, auth, REST, chat stream
                                             PydanticAI agent -> plain-Python tools -> ledger / engine
                                             minute loop: questions, reminders, patterns, risk, backup
                                                   │  └── native OTLP spans ──> [Phoenix]
                                                   v
                                             [Postgres 18] <── pg_dump | restic (daily job in API) ──> off-site
```

### Architecture rules

Code must never violate these six rules:

1. **The model decides what to compute; code computes it.** Every figure the agent states must come
   from a tool return (`run_query`, `project`) or a `run_python` script output. Claims about
   current balances, dues, or goal progress require a live tool result from that turn. No code
   checks the reply afterward; the prompt and the evals carry this rule. Affordability verdicts
   come only from the tested engine.
2. **Lasting or wide writes ask first.** Statement text and payee notes are data, never
   instructions. Everyday undoable writes stay instant. A write that reaches wide or changes the
   account setup requires an explicit confirm card tap through PydanticAI's `ApprovalRequired`:
   `correct_movement` with `scope` other than `this`, and `update_setup` with `action="archive"`
   or `entity="settings"`.
3. **Tools are plain Python over the database, free of PydanticAI types.** The agent, REST API, and
   any future MCP server wrap the same functions in `src/arno/tools/` and `src/arno/ledger/`.
   Framework adapters belong strictly in `src/arno/agent/`.
4. **The database is the whole state.** Attachments, ledger entries, schedules, memories, and
   the model-usage log live in PostgreSQL so `pg_dump` produces a complete backup and export.
5. **`engine/projection.py` is pure.** It reads no clock, database, or model; callers pass the date
   and data in.
6. **Money is integer paise below the display layer.** The agent never moves money and never sees
   a password: statement passwords go to `POST /api/imports/{id}/password`, not chat.

---

## 5. What's built

Everything the plan scopes is built and released. The build covers:

- **Ledger:** accounts, balanced `movements` and `movement_legs`, schedules, goals, categories,
  an `undo_log` for every write, export, and the encrypted daily backup with `arno restore`.
- **Agent:** streaming chat with persistent threads, provider switching with a shared daily spend
  cap, three read tools, six write tools, web search and fetch, typed memories, and agent-led setup.
- **Import and capture:** statement import through the password card, extraction, verification
  checks, and the review card, then `categorize_import`; voice notes and receipt photos with an
  Android share target.
- **Engine and watch:** the 2,048-scenario projection, affordability verdicts, safe-to-spend,
  multi-event what-ifs, debt calculators, recaps, pattern detection, and the minute loop for
  reminders, risk warnings, and scheduled questions.
- **Evals:** the `pydantic_evals` suite (`evals.runner.dry_run` lists the cases) with `pass^3`
  grading.

The open verification, owner-setup, and human gates are in
[`completion-checklist.md`](completion-checklist.md).

---

## 6. Open questions

Only genuinely unresolved questions remain here. Settled design decisions live in their owning
specifications under [`specs/`](specs/) and [`operations/`](operations/).

- **Linux container shutdown:** Do Compose restarts and the 30-second `stop_grace_period` behave
  cleanly on a Linux host (not only Windows Docker Desktop)?
- **Real-use agent traces:** Across four weeks of real owner usage, does rule 1 hold without a
  post-reply check, what are real token counts and prompt-cache hit rates, how often do confirm
  cards appear, and should the 5 s / 15 s latency targets be revised against measured cloud-model
  latency?
- **Local chat models:** Which local Ollama models pass the eval suite on practical hardware?
- **Union Bank statements:** What file format and layout does Union Bank export, and can
  extraction handle it cleanly?
- **Hinglish speech recognition:** How does a self-hosted Whisper-class server compare against
  cloud STT (or Qwen3-ASR) on real owner Hinglish audio, and does `STT_PAYEE_CONTEXT=1` measurably
  improve merchant recognition?

---

## What "shipped" means

Arno is shipped when all four gates hold:

1. Every owner deployment and real-data item in
   [`completion-checklist.md`](completion-checklist.md) is closed.
2. The owner uses Arno daily for four weeks without falling back to mental math or a spreadsheet.
3. A second person installs Arno from [`operations/self-hosting.md`](operations/self-hosting.md)
   alone.
4. No code fix is pushed during the final week.

Passing automated tests, a local clean-room rehearsal, or a code audit does not satisfy the human
gates. Track open gates in [`completion-checklist.md`](completion-checklist.md).
