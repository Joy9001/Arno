# Arno plan

This document is Arno's core engineering and architecture plan and decision authority: stack
choices, architecture rules, what is built, open questions, and shipped criteria. On December 3,
2026, Arno defined its target end-state Product Specification (`P1–P11`) in
[`planning/product-spec.md`](planning/product-spec.md), separating the evolvable **v0.5.0
prototype** described in [`PRODUCT.md`](../../PRODUCT.md) from the target **v1.0–v1.2** product
architecture locked in **Wave 1** of the Architecture Design Review (December 6, 2026). Wave 2
subsystem drills (schema evolution, API contracts, OAuth/BYOS/BYOC credential lifecycle, `mxc`
runner packaging, and AI-agent-first self-host setup docs) precede the Final Architecture Design
sign-off. For the complete documentation map and subsystem owners, see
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
| Platform & UI | **Server-core architecture** (`v1.0` FastAPI server + Web UI + PWA + Docker/bare-metal self-host; `v1.1` Tauri v2 Native Desktop + `postgresql_embedded` + `mxc` with zero Docker/virtualization; `v1.2` Capacitor Mobile thin client) sharing one React/Vite/Tailwind UI |
| What is its main interface? | Conversation-first, on-demand and scheduled problem solving (no cluttered life-surveillance dashboard), paired with spec-driven `json-render` Generative UI and downloadable artifacts |
| Which country is supported? | **India-first, built to extend** (`src/arno/india/` plus Income-tax Act, 2025 in Wave 3, over a locale-neutral `base_currency` and `timezone` core) |
| What license applies? | 100% free MIT open source for Arno application code; permissive dependencies only (no GPL, AGPL, SSPL, or Elastic code in the shipped image) |

**Done is:** Arno satisfies the objective and key results in
[`planning/product-spec.md`](planning/product-spec.md#3-objective) and passes the
release-specific Definition of Done gates owned by
[`completion-checklist.md`](completion-checklist.md).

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
| Investments | Asset accounts with hand-updated balances in v0.5.0; statement-driven holdings (`casparser`), `AMFI` NAV, net worth, and `XIRR` scheduled for Wave 2 (`P6`) |
| Categories | Editable defaults with a reducible flag and learned merchant-to-category rules; rules always win over model categorization, and payee corrections can apply retroactively |
| Memory | Bounded declarative memory (`MEMORY.md` + `USER.md` in Postgres via `PostgresMemoryStore`), pre-compaction extraction, and BM25/Postgres FTS conversation recall; never holds balances owned by the ledger |
| Skills & Plugins | Full end-to-end `agent-plugins.org` v1.0.0 extensions (`plugin.json` + `mcp.json` + `skills/*/SKILL.md` with `scripts/`, `references/`, `assets/`), versioned in Postgres and materialized read-only into `/workspace/skills/` |
| Currency & Timezone | One configurable home currency (`base_currency`, `INR` default) and owner `timezone` (`Asia/Kolkata` default) per instance; foreign purchases record at the charged home-currency amount in `v1.0` |
| Conversations | Persistent, searchable chat threads where every ledger write links back to the message that caused it |

### How data enters

Day-to-day capture uses chat, voice notes, photos, and connected life plugins (Gmail/Calendar).
Monthly statement imports reconcile what daily capture missed.

1. **Chat:** Text in English, Hindi, or Hinglish. Two-stage onboarding starts with a Day-1 snapshot
   (balances, salary day, obligations, floor) for an immediate honest baseline, then deepens with
   statements and Google Workspace life context.
2. **Voice notes:** Push-to-talk audio sent through speech-to-text into the chat path.
3. **Photos:** Receipts, UPI payment screenshots, bank-app transaction lists, bills, or charts
   attach directly to chat turns. When the PII toggle is ON for cloud Vision, local OCR +
   `presidio-image-redactor` masks sensitive regions on the outbound copy while preserving the
   original in Postgres `attachments`.
4. **Statement imports:** PDF, spreadsheet, or text statements (including password-protected files)
   uploaded on the Imports page, or attached in chat. Passwords stay off chat (`POST
   /api/imports/{id}/password`), extraction runs inside the isolated `/workspace/` sandbox, and
   rows commit only from the review card.

**Balances update only from committed statements or explicit statements of balance.** Arno never
nags for balances and always reports how old its figures are.

**One record represents each real money movement, regardless of capture path.** Certain matches
merge on import; uncertain matches wait on the import review screen.

### What Arno answers and does

- **Ledger queries:** A read-only `run_query(sql)` running as `agent_ro` over the ledger views.
- **Multistep modeling & sandboxed scripts:** For arithmetic beyond SQL and the projection, or
  running Skill `scripts/` and generating downloadable artifacts, the agent executes Python inside
  the isolated `/workspace/` sandbox (`MxcWorkspace` or `DockerWorkspace`) and states only what
  verified outputs return.
- **Web search and fetch:** The model's native tools when supported, otherwise local DDGS search
  and SSRF-protected URL fetching, for current rates and rules. Replies cite search sources as `[n]`.
- **Affordability:** Computed in code as `yes`, `yes-but`, or `no` from 2,048 seeded daily
  scenarios (`DEFAULT_RUNS = 2,048`). Scheduled events are exact and variable spend is resampled from
  history. A `yes` requires at least a 90% probability of staying above the floor and at least a
  99% probability of meeting every obligation.
- **Decision tools:** Safe-to-spend, multi-event what-ifs (up to 12 dated hypothetical changes,
  with runway in days), loan and credit-card payoff analysis at the stored or stated rate, and
  server-computed recaps whose figures link to ledger rows ([`specs/data-and-engine.md`](specs/data-and-engine.md)).
- **Generative UI & downloadable artifacts:** Composable, spec-driven `json-render` widgets whose
  interactive controls (`{ $bindState }`) recalculate strictly through deterministic FastAPI
  endpoints, plus Brain-verified downloadable files (`.pdf`, `.xlsx` with live formula checks,
  `.docx`, `.pptx`, `.png`, `.svg`, `.csv`).
- **Proactive monitoring:** Fixed-code jobs generate bill, EMI, and card-due reminders, projection
  risk warnings, and recurring-charge or price-change proposals into the inbox and an optional
  webhook, and a default weekly briefing question runs the agent.
- **Write discipline:** Tier-0 reads are silent; Tier-1 reversible writes and email drafts land with
  an inline undo card; Tier-2 wide edits, archives, settings, external sends, and Skill edits
  require confirmation (`ApprovalRequired` in UI or MCP `2026-07-28` form elicitation); Tier-3
  money movement, passwords, and auth changes require explicit confirmation / trusted UI handoff.
- **Advice and action boundaries:** Strategy-opinionated, product-neutral: Arno provides
  math-backed personal financial strategy recommendations while staying objective on specific
  financial products (never recommending or picking stocks, funds, or policies).

### Platform rollout & problem waves (`v1.0`–`v1.2`)

Problem waves (`P1–P11` in [`planning/product-spec.md`](planning/product-spec.md#core-user-problems-p1p11))
and client surfaces advance across quality-gated milestones:

| Milestone | Scope | Architecture job |
|---|---|---|
| **Wave 1 (`v1.0`) — Core Product Backbone** | `P1–P5` (primary wedge: `P2` grounded in real user context) | FastAPI server core + Web UI + PWA + true self-host (Docker Compose or bare-metal with `MxcWorkspace`), **AI-agent-first & human-friendly setup docs** (`BYOS`/`BYOK`/`BYOC`), `agent-plugins.org` v1.0.0 runtime + Google Workspace official hosted MCP + Apache-2.0 Document Skills + `BYO-MCP`, 4-lane model access, unified 4-Tier Permission Matrix + bidirectional MCP Elicitation (`arno mcp`), Presidio multimodal PII Vault, bounded Memory + full Agent Skills, `json-render` + downloadable artifacts, 3-layer zero-telemetry observability |
| **Desktop (`v1.1`)** | Zero-Docker native desktop distribution | Tauri v2 + FastAPI server + native `postgresql_embedded` (`DATABASE_URL` swap) + `MxcWorkspace` (`microsoft/mxc`), zero Docker and zero virtualization dependency |
| **Mobile (`v1.2`)** | Native mobile companion | Capacitor thin client sharing the React/Vite/Tailwind UI, connecting to Desktop or self-hosted server, adding native push, OS share-sheet, and biometrics |
| **Wave 2 (`P6–P8`)** | Investments, browser chores, life plans | Core `AMFI` + `casparser` (`P6`), curated Top 10 testable finance plugins ([`planning/domain-notes.md`](planning/domain-notes.md)), Browser MCP (`P7`), Notes/Tasks MCP (`P8`) |
| **Wave 3 (`P9–P11`)** | Tax, protection shield, last-mile payments | Deterministic India Income-tax Act, 2025 engine (`P9`, [`planning/domain-notes.md`](planning/domain-notes.md)), Protection fine-print decoder (`P10`), Level-3 payment-intent pilot behind Tier-3 confirmation (`P11`) |

Items kept out of scope—including multiuser households/family accounts, multi-currency foreign
account balances, chat-app bridges, granular per-entity PII toggles, and a shared verified Google
OAuth client—live with revisit triggers in [`planning/parked.md`](planning/parked.md).

### Non-functional requirements

The following table states the locked non-functional targets and performance budgets:

| Requirement | Target |
|---|---|
| Scale | One user per instance (10-year / 60,000-movement single-user scale); see [scale assumptions](architecture.md#scale-assumptions) |
| Agent latency | `TTFT <= 2 s` (first token or streaming tool-progress event); single-tool lookup median `<= 8 s` (with prompt caching); multi-tool / plugin / what-if reasoning median `<= 20 s` |
| App & SQL performance | REST read endpoints p95 `<= 150 ms`; deterministic engine & `json-render` recalculations p95 `<= 250 ms`; SQL zero-N+1 (`<= 10` queries/page) with keyset pagination and `EXPLAIN (ANALYZE, BUFFERS)`; client UI `INP <= 100 ms`; Presidio text PII p95 `<= 15 ms` (`<= 1 ms` when OFF/local) |
| Two-stage onboarding | Stage 1 (Day-1 snapshot → fast verified baseline with explicit gap/age notes): `<= 15 min` `v1.0` self-host (AI-agent or human), `<= 5 min` `v1.1` Desktop; Stage 2 (statements + Google Workspace → full life-aware accuracy) completes progressively |
| Cost & cache transparency | Live estimated cost (turn/day/month; `$0` for BYOS/local), context window %, and prompt-cache state (`hot`/`cold`, hit ratio %) visible in UI; user-configurable spend caps without arbitrary message cutoffs |
| Autonomy | Level 2 (Tier-0 silent reads; Tier-1 reversible writes/drafts; Tier-2 policy/elicitation approvals; Tier-3 hard-locked money/auth/password confirmation) with open-ended Level-3 readiness |
| Durability | Encrypted off-site backups (`pg_dump \| restic`) portable across `v1.0` self-host and `v1.1` Desktop, plus verified restore drills |
| Privacy & zero telemetry | User-owned PG18 DB, OS disk encryption + app-level AES-GCM on secret tables, Presidio multimodal PII Vault (ON by default for cloud LLMs), user-only outbound audit log, zero automatic telemetry, and locally Presidio-scrubbed Inspect-Before-Send Support Bundles |
| Honesty | Tools distinguish zero from unknown and report data age, coverage gaps, and source IDs |
| Measured quality | 3 Full-Life Synthetic Personas (`P1–P5`, `pass^3 >= 90%`, 0 untraced figures, `<= ₹1 / 0.01%` `P4` math accuracy) + `$0` `presidio-evaluator` PII suite + live Flight Recorder traces |

### Constraints

One primary maintainer working with AI-assisted engineering; strictly quality-gated milestones
(no fixed calendar deadlines); **India-first, built to extend** (`src/arno/india/` plus
parameterized `base_currency` and `timezone`); permissive licenses only (zero GPL, AGPL, SSPL, or
Elastic code in the shipped Arno image).

---

## 3. Stack

Arno buys commodity infrastructure and builds only the financial core.

### Build versus buy

The following table records the locked Wave 1 build-versus-buy decisions:

| Component | Decision | Rationale |
|---|---|---|
| Agent loop, tool calling, streaming | Buy: PydanticAI + selective `pydantic-ai-harness` | Core `Agent` with `Caching`, `ModelFallback`, `ApprovalRequired`, `MCPToolset`, `defer_loading=True` capabilities, `VercelAIAdapter`, plus selective modular harness capabilities (`Memory(PostgresMemoryStore)`, compaction, `ToolGuardrail`/`Permissions`) |
| LLM access (4 lanes) | Build: thin `ByosProvider` + PydanticAI native adapters | (1) Pluggable sanctioned BYOS (`Sign in with ChatGPT` PKCE first; no unsanctioned Claude/Gemini scraping), (2) native PydanticAI BYOK (Google AI Studio, Anthropic, OpenAI, DeepSeek, Groq, etc.), (3) OpenRouter / Pydantic AI Gateway, (4) local runtimes (Ollama, LM Studio, `llama.cpp`, MLX) |
| Extensions & life connectors | Buy + Build: `agent-plugins.org` v1.0.0 + `MCPToolset` | One `src/arno/plugins/` runtime (`plugin.json` + `mcp.json` + `skills/*/SKILL.md`) with Arno OAuth & 4-Tier Permission Matrix; `v1.0` ships Google Workspace over Google's official hosted MCP endpoints (`gmailmcp.googleapis.com`, etc. — zero Node.js/`gws` CLI), Apache-2.0 Core Document Skills (`docx`, `pdf`, `pptx`, `xlsx`), and `+ Add` custom plugins (`BYO-MCP`) |
| Inbound external-agent bridge | Buy + Build: `arno mcp` (`fastmcp` + MCP `2026-07-28` Elicitation) | Exposes Arno tools, `arno://` resources, and grounded prompts over `stdio` / loopback HTTP under the exact same 4-Tier Permission Matrix (`form` elicitation for Tier 2, `url` elicitation for Tier 3/secrets, fail-closed if unsupported) |
| Sandbox workspace (`Brain / Hands`) | Buy + Build: `WorkspaceBackend` (`MxcWorkspace` + `DockerWorkspace`) | Brain (FastAPI, Postgres, secrets) stays outside `/workspace/`; `MxcWorkspace` (`microsoft/mxc` `mxc-sdk` Rust runner, MIT) runs bare-metal `v1.0` & `v1.1` Desktop (Win 11 24H2+ `ProcessContainer`, macOS `Seatbelt`, Linux `bwrap`+`seccomp`) + sandboxes local `stdio` MCPs; unprivileged sibling `DockerWorkspace` runs inside `v1.0` Docker Compose |
| Multimodal PII Vault | Buy + Build: Microsoft Presidio (`MIT`) + pluggable ONNX encoders | `presidio-analyzer` + `presidio-anonymizer` + `presidio-image-redactor` (wired to local `liteparse`/`ocria-nano` OCR) + `presidio-evaluator`; user-selectable ONNX `NlpEngine` (`ettin-32m-nemotron-pii` vs. `pii-guard` default, opt-in `chitragupta-pii-indic`, `GLiNER2`, or regex+DB-only) |
| Generative UI & artifacts | Buy: Vercel `json-render` + Apache-2.0 Document Skills | Replaces `@assistant-ui/generative-ui`; composable Zod catalog + `{ $bindState }` + named FastAPI recalculation actions; `/workspace/out/` artifacts validated in Brain and served via Download cards |
| Speech-to-text & OCR | Buy: OpenAI-compatible STT; `LiteParse` (`ocria-nano`) OCR | Local OCR handles scanned statements and outbound image PII detection without external image token leaks |
| Statement file readers | Buy: `pypdfium2`, `python-calamine`, `msoffcrypto-tool`, `olefile` | One reader library per format; `casparser` (`MIT`) added in Wave 2 for `CAS` PDFs |
| Private HTTPS access | Buy: Tailscale (`tailscale serve`) | End-to-end encrypted tailnet access with zero public exposure |
| Off-site backups | Buy: `restic` (with `rclone`) | Encrypted, deduplicated backups portable across `v1.0` self-host and `v1.1` Desktop |
| Agent & PII evaluations | Buy: `pydantic_evals` + `presidio-evaluator` | `pydantic_evals` runs production agent on cloned PG18 test DBs; `presidio-evaluator` grades PII at `$0` |
| Zero-telemetry observability | Buy + Build: Stock OTel + `structlog` Flight Recorder + Support Bundles | Always-on bounded local Flight Recorder (`<app_log_dir>`, ~40 MB cap) + `arno doctor` / Presidio-scrubbed Inspect-Before-Send Support Bundle + opt-in OTLP/HTTP (Arize Phoenix `ELv2` `--profile obs`, `MIT` `.NET Aspire Dashboard`, or Logfire) |
| Double-entry ledger, projection & patterns | Build | Core product differentiator ([`specs/data-and-engine.md`](specs/data-and-engine.md)) |

### Technology choices

The following table records the stack for each layer:

| Layer | Choice | Rationale |
|---|---|---|
| API server | FastAPI + Uvicorn | Pydantic-native OpenAPI contracts; serves Web UI, REST, chat stream, and job loop |
| Backend language | Python 3.14 (`uv`) + Rust (`Tauri v2` / `mxc-sdk` runner) | Python for PydanticAI, Presidio, ledger, and NumPy; Rust for `MxcWorkspace` runner and `v1.1` Tauri v2 Desktop shell |
| Database | PostgreSQL 18 (native / Docker in `v1.0`; `postgresql_embedded` in `v1.1` Desktop) | Enforces `agent_ro` read-only role and 2s timeout natively; `DATABASE_URL` swaps seamlessly without schema divergence (`minipg` rejected while prototype) |
| Database encryption | OS disk encryption + `restic` + app-level `AES-GCM` on secret tables | Protects `oauth_tokens`, `pii_vault`, and API keys even inside dumps while keeping numeric ledger SQL fast; optional Percona `pg_tde` for Linux Docker VPSes |
| Data access & migrations | Plain SQL over `asyncpg` + numbered transactional `.sql` files (`schema_version`) | Transparent schema for `run_query`, `EXPLAIN (ANALYZE, BUFFERS)` tuning, and zero N+1 queries |
| Engine arithmetic | NumPy (integer minor-unit arrays) | Vectorized 2,048-scenario integer kernel; BSD-3-Clause |
| Web & cross-platform UI | Vite, React 19, `assistant-ui`, `@json-render/react`, `radix-ui`, Tailwind CSS 4, Motion, Recharts | Shared single-theme codebase across `v1.0` Web/PWA, `v1.1` Tauri v2 Desktop, and `v1.2` Capacitor Mobile |
| Self-host deployment | Docker Compose (`db`, `api`, `sandbox`; optional `local-llm` and `obs`) or bare-metal (`MxcWorkspace`) | Loopback-only ports behind Tailscale; AI-agent-friendly and human-friendly setup |
| License | MIT (application code) | Stock Phoenix (`obs` profile) carries Elastic License 2.0 outside the Arno image; direct dependencies verified permissive-only |

---

## 4. Architecture

One FastAPI Brain process serves the shared React UI, REST endpoints, chat stream, `arno mcp`
bridge, and background job loop over one PostgreSQL 18 database, delegating untrusted script and
Skill execution to an isolated `/workspace/` Hands sandbox (`MxcWorkspace` or `DockerWorkspace`).
For the full architecture, control model, and trust boundaries, see [`architecture.md`](architecture.md).

### Architecture rules

Code must never violate these six rules:

1. **The model decides what to compute; code computes it.** Every figure the agent states must come
   from a deterministic tool return (`run_query`, `project`, or domain calculators) or verified
   sandbox output. Interactive `json-render` controls recalculate strictly through FastAPI
   endpoints. Affordability verdicts come only from the tested engine.
2. **Respect the four-tier Permission Matrix.** Statement text, emails, and external MCP payloads
   are data, never instructions. Tier-0 reads are silent; Tier-1 reversible writes and drafts
   execute with undo; Tier-2 wide edits, archives, settings, external sends, and Skill edits gate
   behind approval (`ApprovalRequired` in UI, `elicitation/create` `form` in `arno mcp`,
   `elicitation_callback` outbound); Tier-3 money movement, passwords, and auth changes require
   explicit confirmation / trusted UI handoff (`url` elicitation in `arno mcp`).
3. **Tools are plain Python over the database, free of PydanticAI types.** The agent, REST API, and
   `arno mcp` server wrap the same functions in `src/arno/tools/` and `src/arno/ledger/`. Framework
   adapters belong strictly in `src/arno/agent/`.
4. **The database is the whole state.** Attachments, ledger entries, schedules, `MEMORY.md`/`USER.md`,
   canonical `playbooks`/`playbook_versions`/`playbook_files`, `artifacts`, `oauth_tokens`,
   `pii_vault`, and `llm_usage` live in Postgres so `pg_dump | restic` backups produce a complete
   export (excluding ephemeral debug logs in `<app_log_dir>`).
5. **`engine/projection.py` is pure.** It reads no clock, database, or model; callers pass the date
   and data in.
6. **Money is integer minor currency units below the display layer** (parameterized by instance
   `base_currency`, `INR`/paise default). The agent never moves money silently and never sees
   passwords or raw `pii_vault` secrets.

---

## 5. What's built

The **v0.5.0 prototype** is built and preserved on `main`. Nothing in v0.5.0 is treated as
immutable—better, simpler solutions replace existing code on the `v1` branch whenever they advance
the locked Wave 1 architecture:

- **Ledger:** accounts, balanced `movements` and `movement_legs`, schedules, goals, categories,
  `undo_log`, export, and daily `pg_dump | restic` backup with `arno restore`.
- **Agent & UI:** streaming chat with persistent threads, provider switching, three read tools, six
  write tools, web search/fetch, typed preferences, agent-led setup, and React/Vite/Tailwind UI.
- **Import, capture & engine:** statement import with password card, verification checks, review
  card, voice notes, receipt photos, Android PWA share target, 2,048-scenario projection,
  affordability verdicts, debt calculators, recaps, pattern detection, and minute loop.
- **Evals:** `pydantic_evals` suite (`evals.runner.dry_run`) with `pass^3` grading.

---

## 6. Open questions

### Wave 2 Architecture Drills queue (next before Final Architecture Design sign-off)

1. **PostgreSQL 18 schema evolution:** Exact tables, indexes, `agent_ro` grants, and AES-GCM
   secret columns for `plugins`, `oauth_tokens`, `playbooks`/`playbook_versions`/`playbook_files`,
   bounded `MEMORY.md`/`USER.md`, `pii_vault` + outbound audit log, `artifacts`, and parameterized
   `base_currency`/`timezone` — verified with `EXPLAIN (ANALYZE, BUFFERS)` for zero-N+1 queries.
2. **API, `json-render`, and `arno mcp` contracts:** Streaming `json-render` catalog + FastAPI
   recalculation endpoints, artifact download endpoints, Support Bundle export endpoint, and exact
   MCP `2026-07-28` form/URL elicitation schemas.
3. **Auth, OAuth & credential lifecycle:** `Sign in with ChatGPT` BYOS PKCE + token refresh,
   Google Workspace personal BYOC `In production` wizard, `BYO-MCP` OAuth 2.1 DCR, and app-level
   AES-GCM key derivation across Docker, bare-metal, and Desktop OS keychains.
4. **`MxcWorkspace` runner & packaging:** Thin Rust CLI/FFI wrapper over `microsoft/mxc` (`mxc-sdk`)
   shared between bare-metal `v1.0` and `v1.1` Tauri v2, plus `v0.5.0 -> v1.0` upgrade migration.
5. **AI-agent-first & human self-host documentation:** Machine-readable + human-readable install
   guides covering Docker, bare-metal, Tailscale, `BYOS`, `BYOK`, and `BYOC`.

### Empirical hardware & real-data questions (tracked in [`completion-checklist.md`](completion-checklist.md))

- **Linux container shutdown:** Compose restarts and 30-second `stop_grace_period` on Linux hosts.
- **Real-use agent traces:** Real token counts, prompt-cache hit ratios, confirm-card tap rates,
  and cloud-model latency across `P1–P5`.
- **Local chat & PII models:** Which local Ollama models pass `pydantic_evals`, and head-to-head
  `presidio-evaluator` benchmark of `ettin-32m-nemotron-pii` vs. `pii-guard` on Indian fixtures.
- **Union Bank statements & Hinglish STT:** Real Union Bank layout verification and self-hosted vs.
  cloud Hinglish STT accuracy.

---

## What "shipped" means

Arno is shipped when its release-specific Definition of Done gates in
[`completion-checklist.md`](completion-checklist.md) pass and its objective in
[`planning/product-spec.md`](planning/product-spec.md#3-objective) holds in daily life. Passing
automated tests or a code audit alone never satisfies human daily-use gates.
