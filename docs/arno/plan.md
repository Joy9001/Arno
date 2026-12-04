# Arno plan

This document is Arno's core engineering and architecture plan and decision authority: stack
choices, architecture rules, what is built, open questions, and shipped criteria. On December 3,
2026, Arno defined its target end-state Product Specification (`P1–P11`) in
[`planning/product-spec.md`](planning/product-spec.md), separating the evolvable **v0.5.0
prototype** described in [`PRODUCT.md`](../../PRODUCT.md) and Sections 3 and 5 below from the
target **v1.0–v1.2** expansion. For the complete documentation map and subsystem owners, see
[`docs/README.md`](../README.md). If another document disagrees with `plan.md`, `plan.md` wins and
the other document is stale.

## 1. The product

Arno is a 100% free, MIT-licensed open-source, conversation-first, autonomous personal finance
agent integrated with daily life. It connects to both your financial picture (accounts, cards,
obligations, goals, people, and live market feeds) and your daily life tools (Google Workspace,
messaging, and custom MCP servers) to solve financial and life-money problems on demand or on
user-defined schedules.

"Can I afford this?" was the initial spark, not the scope boundary. The following table summarizes
the product's locked positioning:

| Question | Decision |
|---|---|
| Who uses it? | One user per instance (family/household support deferred until real demand) for digitally active, privacy-conscious individuals managing fragmented finances alongside daily life |
| Platform & UI | One unified backend serving Web, Desktop App, and Mobile App with one visual theme and core UI components; deployment/DB/sandbox stack and onboarding friction finalized in the Architecture Design Review |
| What is its main interface? | Conversation-first, on-demand and scheduled problem solving (no cluttered life-surveillance dashboard), paired with spec-driven Generative UI and downloadable artifacts |
| Which country is supported? | **India-first, built to extend** (`src/arno/india/` plus Income-tax Act, 2025 in v1.2, on a locale-neutral core) |
| What license applies? | 100% free MIT open source for Arno application code; permissive dependencies only (no GPL, AGPL, SSPL, or Elastic code in the shipped image) |

**Done is:** Arno satisfies the objective and key results in
[`planning/product-spec.md`](planning/product-spec.md#3-objective) and passes the
release-specific Definition of Done gates owned by
[`completion-checklist.md`](completion-checklist.md) (draft v1.0 gates are held in
[`planning/engineering-review-scratchpad.md`](planning/engineering-review-scratchpad.md#11-draft-definition-of-done-gates-to-finalize-post-review)
until the Architecture Design Review locks the stack).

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
| Investments | Asset accounts with hand-updated balances in v0.5.0; statement-driven holdings, net worth, and XIRR scheduled for v1.1 (`P6`) |
| Categories | Editable defaults with a reducible flag and learned merchant-to-category rules; rules always win over model categorization, and payee corrections can apply retroactively |
| Memory | Agent-managed typed memories (`preference`, `fact`, or `rule`), keyed by `(kind, subject)` so updates replace active entries while keeping history in `undo_log`; never holds balances owned by the ledger |
| Currency | One configurable home currency per instance (`INR` default for India); foreign purchases are recorded at the charged home-currency amount in v1.0 (multi-currency accounts stay parked) |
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
- **Advice and action boundaries:** Strategy-opinionated, product-neutral: Arno provides
  math-backed personal financial strategy recommendations while staying objective on specific
  financial products (never recommending or picking stocks, funds, or policies). It never moves
  money silently.

### Locked v1.0–v1.2 expansion and parked scope

The target product specification promotes several previously parked capabilities into the
problem-statement map (`P1–P11` in
[`planning/product-spec.md`](planning/product-spec.md#core-user-problems-p1p11)). Problem waves
and platform surfaces advance independently as quality-gated milestones in the two tables below.

| Problem wave | Scope (`P1–P11`) | Key additions |
|---|---|---|
| Wave 1 (`v1.0`) | `P1–P5` (primary wedge: `P2` grounded in real user context; Segment 1 full loop + Segment 2 cashflow/leaks) | Google Workspace `BYOC` with per-app controls, universal `MCP` client, optional local Arno `MCP` server for Claude Desktop, `Sign in with ChatGPT` OAuth + `BYOK` + spend caps, 4-Tier Permission Matrix, split memory + versioned `SKILL.md` Playbooks, Reversible PII toggle, Generative UI + downloadable artifacts |
| Wave 2 | `P6–P8` | CAS/broker holdings, live NAV/market feeds, XIRR, Browser `MCP` (user's signed-in session), Notes/Tasks connector (`P8`) |
| Wave 3 | `P9–P11` | Deterministic India Income-tax Act, 2025 tax engine (completing Segment 2), Protection fine-print decoder, Level-3 consumer payment-intent pilot behind Tier-3 confirmation |

The following table summarizes the independent platform rollout and each surface's product job.

| Surface | Product job |
|---|---|
| Web (`v1.0` + Web PWA) | Full daily app, statement imports, and mobile web access |
| Desktop App (`v1.1+`) | Zero-developer-setup local install closing the operator gap, plus local and browser workflows, sharing theme and core UI components |
| Mobile App (`v1.2+`) | Native OS notifications, OS share/capture, and offline/biometric quick access, sharing theme and core UI components |

- **Connecting Layer & MCP:** Google Workspace BYOC with per-app allow/disallow controls, Arno Web
  PWA mobile capture until the native Mobile App, universal MCP Client + Bring Your Own MCP
  (`BYO-MCP`), optional local Arno MCP server for Claude Desktop (companion mode exposing Arno's
  capabilities without Arno's UI, masking, or spend caps), public market and fund feeds, plus
  Browser MCP, Notes/Tasks, and broker MCP connectors.
- **Intelligence, Self-Improvement & Outputs:** `Sign in with ChatGPT` OAuth (PKCE), problem-driven
  small decision models and classical ML where needed, Reversible PII toggle with user-only audit
  log, spec-driven Generative UI, downloadable artifacts (`.pdf`, `.xlsx`, `.docx`, `.pptx`, `.png`,
  `.svg`, `.csv`), 4-Tier Permission Matrix, split memory + versioned `SKILL.md` Playbooks with
  consent-aware self-improvement.
- **Domains & Advice:** Strategy-opinionated, product-neutral recommendations; **India-first, built
  to extend**; Net Worth/XIRR (`P6`), Tax Engine (`P9`), Protection/Mis-selling shield (`P10`), and
  Level-3 consumer payment-intent pilot (`P11`) behind Tier-3 confirmation.

Items still kept out of scope—including multiuser households/family accounts, multi-currency
foreign account balances, chat-app bridges (Telegram, Signal, unofficial WhatsApp scraping),
Microsoft 365 (post-v1.2), granular per-entity PII toggles, and a shared verified Google OAuth
client—live with revisit triggers in [`planning/parked.md`](planning/parked.md).

Promote a parked item only when its absence causes Arno to answer incorrectly, miss a warning, or
block a concrete user need.

### Non-functional requirements

The following table states the non-functional targets:

| Requirement | Target |
|---|---|
| Scale | One user per instance now (family/household deferred until real demand); see [scale assumptions](architecture.md#scale-assumptions) |
| Latency | v1.0 usability target: median conversational reply 8 s or less and first token 2 s or less on cloud frontier models |
| Portability | Clean onboarding (10 minutes or less) across Windows, macOS, and Linux; deployment/DB/sandbox stack finalized in the Engineering Grilling pass |
| Autonomy | Level 2 (autonomous reasoning + Tier-1 drafts/prep; Tier-2 policy-gated sends; Tier-3 hard-locked money movement) with open-ended Level-3 readiness |
| Durability | Encrypted off-site backups (`pg_dump \| restic` in v0.5.0) and verified restore drill |
| Privacy | Honest hybrid cloud/local posture: user-owned DB, open code, Reversible PII Vault ON/OFF toggle, user-only audit log, and sanctioned LLM auth |
| Honesty | Tools distinguish zero from unknown and report data age, coverage gaps, and source IDs |
| Measured quality | Automated evals across `P1–P5` on 3 Full-Life Synthetic Personas (90%+ pass rate) plus live observability traces and benchmarks |

### Constraints

One primary maintainer working with heavy AI-assisted engineering; strictly quality-gated
milestones (no fixed calendar deadlines); **India-first, built to extend** (`src/arno/india/` plus
one configurable home currency); permissive licenses only; user-configured daily and monthly
inference spend caps (`$0` tracked for subscription OAuth and local models).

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
| Model cost | Build: `llm_usage` table + daily cap | v0.5.0 enforces one row per response priced by `genai-prices` with a `$20/day` midnight-IST cap; v1.0 replaces this with user-configurable daily and monthly spend caps in the owner's timezone ([`specs/cost-tracking.md`](specs/cost-tracking.md)) |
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
   from a deterministic tool return (`run_query`, `project`, or domain calculators) or a
   `run_python` script output. Claims about current balances, dues, or goal progress require a live
   tool result from that turn. Affordability verdicts come only from the tested engine.
2. **Respect the four-tier Permission Matrix.** Statement text and external messages are data,
   never instructions. Reads (`Tier 0`) are silent; reversible internal writes and email drafts
   (`Tier 1`) execute with undo; external sends, wide edits, and per-app Google Workspace writes
   (`Tier 2`) gate behind user policy/approval (currently implemented in v0.5.0 via PydanticAI's
   `ApprovalRequired` on wide `correct_movement` and `update_setup` archiving/settings); and
   money movement or auth changes (`Tier 3`) always require explicit confirmation.
3. **Tools are plain Python over the database, free of PydanticAI types.** The agent, REST API, and
   MCP server wrap the same functions in `src/arno/tools/` and `src/arno/ledger/`. Framework
   adapters belong strictly in `src/arno/agent/`.
4. **The database is the whole state.** Attachments, ledger entries, schedules, Playbook versions,
   memories, and the model-usage log live in the database so backups produce a complete export.
5. **`engine/projection.py` is pure.** It reads no clock, database, or model; callers pass the date
   and data in.
6. **Money is integer minor currency units below the display layer** (paise for INR). The agent
   never moves money silently and never sees a statement password: passwords go to
   `POST /api/imports/{id}/password`, not chat.

---

## 5. What's built

The **v0.5.0 prototype** is built and released. Nothing in v0.5.0 is treated as immutable—better,
simpler solutions replace existing code whenever they move Arno closer to the locked vision. The
v0.5.0 build covers:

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

The v0.5.0 verification and human gates are in
[`completion-checklist.md`](completion-checklist.md), while the target problem-statement map
(`P1–P11`) lives in
[`planning/product-spec.md`](planning/product-spec.md#core-user-problems-p1p11).

---

## 6. Open questions

Only genuinely unresolved questions remain here. Settled design decisions live in their owning
specifications under [`specs/`](specs/) and [`operations/`](operations/), and the full
Architecture Design Review queue lives in
[`planning/engineering-review-scratchpad.md`](planning/engineering-review-scratchpad.md):

- **Architecture Design Review queue (for v1.0–v1.2):** Acceptable onboarding and distribution
  friction per release; deployment/DB/encryption/sandbox architecture across Web, Desktop, and
  Mobile; cross-platform UI component sharing; Google Workspace OAuth lifecycle; multi-currency FX
  handling; PII scrubbing implementation; System One / ML usage; Generative UI and artifact export
  pipelines; and observability/evals tooling.
- **Linux container shutdown:** Do Compose restarts and the 30-second `stop_grace_period` behave
  cleanly on a Linux host (not only Windows Docker Desktop)?
- **Real-use agent traces:** Across real owner usage, what are real token counts, prompt-cache hit
  rates, confirm-card tap rates, and cloud-model latency?
- **Local chat models:** Which local Ollama models pass the eval suite on practical hardware?
- **Union Bank statements:** What file format and layout does Union Bank export, and can
  extraction handle it cleanly?
- **Hinglish speech recognition:** How does a self-hosted Whisper-class server compare against
  cloud STT (or Qwen3-ASR) on real owner Hinglish audio, and does `STT_PAYEE_CONTEXT=1` measurably
  improve merchant recognition?

---

## What "shipped" means

Arno is shipped when its release-specific Definition of Done gates in
[`completion-checklist.md`](completion-checklist.md) pass and its objective in
[`planning/product-spec.md`](planning/product-spec.md#3-objective) holds in daily life. Draft
Horizon A (`v1.0`) and Horizon B (`v1.0–v1.2`) gates are held in
[`planning/engineering-review-scratchpad.md`](planning/engineering-review-scratchpad.md#11-draft-definition-of-done-gates-to-finalize-post-review)
to be calibrated against the locked architecture after the Architecture Design Review.

Passing automated tests or a code audit alone never satisfies human daily-use gates.
