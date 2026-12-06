# Architecture

This document explains how Arno's pieces fit together: the Brain/Hands split, control and
autonomy, the agent loop, ground truth, plugins and skills, memory, trust boundaries, reliability,
zero-telemetry observability, and performance budgets. Decisions live in [`plan.md`](plan.md);
subsystem schemas and contracts live in [`specs/`](specs/). Diagrams in `diagrams/` reflect the
`v0.5.0` prototype baseline and will be refreshed after Wave 2 drills finalize schemas and APIs.

![Agentic system design in ten steps](diagrams/sd-framework.png)

_Figure: Arno's architecture across four layers—requirements, the agent's world, trust and
reliability, and operations—with evals feeding back into requirements
([note](diagrams/sd-framework.md))._

## Architecture overview

Arno is a single-user, server-core personal finance system built around one FastAPI **Brain**
process and one PostgreSQL 18 database, paired with an isolated `/workspace/` **Hands** sandbox.
Throughput is small, so correctness, auditability, privacy, and crisp response latency shape every
boundary.

### Deployment modes (`v1.0`–`v1.2`)

The same FastAPI Brain, PostgreSQL 18 schema, and React/Vite/Tailwind UI run across three
distribution surfaces:

- **`v1.0` Self-Host Server & Web/PWA:** Runs via Docker Compose (`db`, `api`, sibling `sandbox`;
  optional `local-llm` and `obs` profiles) or bare-metal (`arno serve` + `MxcWorkspace`) behind
  Tailscale, serving the Web UI and Android/desktop PWA.
- **`v1.1` Native Desktop:** Tauri v2 wraps the shared React UI and spawns the FastAPI Brain +
  native `postgresql_embedded` + `MxcWorkspace` (`microsoft/mxc`) locally with zero Docker and zero
  virtualization dependency. `DATABASE_URL` swaps cleanly with `v1.0` self-host, keeping `pg_dump`
  and `restic` backups 100% portable.
- **`v1.2` Native Mobile:** Capacitor thin client sharing the React UI, connecting over Tailscale
  or LAN to the user's Desktop or self-hosted server, adding OS push notifications, share-sheet
  capture, and biometrics.

### Scale assumptions

One person for each instance: 100–500 transactions a month (about 60,000 rows over ten years, well
under 50 MB), 10–50 chat turns a day in one active conversation, and 3–5 statements a month plus a
12-month backfill at setup. Context per turn holds compact summaries and row IDs, never hundreds of
raw rows.

| Dimension | Assumption |
|---|---|
| Users | One person for each instance |
| Transactions | 100–500 a month (~60,000 rows over ten years, well under 50 MB) |
| Chat volume | 10–50 turns a day; one active conversation at a time |
| Statements | 3–5 files a month, plus a 12-month backfill at setup |
| Context per turn | Compact summaries and row IDs, never hundreds of raw rows |

---

## Control and autonomy

Code owns every invariant that must hold on every run; the model owns language, judgment, and
selecting what to compute.

![The agent loop runs for you and for your statements](diagrams/sd-agent-vs-workflow.png)

_Figure: User chat and user-scheduled questions invoke agent loops, while statement import,
built-in alerts and reminders run as deterministic code
([note](diagrams/sd-agent-vs-workflow.md))._

### Unified 4-tier Permission Matrix

One `PermissionMatrix` module governs Arno chat, outbound MCP plugins, and inbound external agents
(`arno mcp`):

| Tier | Actions | Arno UI | Outbound MCP Plugins | Inbound `arno mcp` (MCP `2026-07-28`) |
|---|---|---|---|---|
| **Tier 0 (Read)** | `run_query`, `project`, `get_snapshot`, `get_recap`, calculators, read-only MCPs | Silent | Silent (`readOnlyHint: true`) | Silent (`readOnlyHint: true`) |
| **Tier 1 (Reversible)** | `record_movements`, `correct_movement(scope="this")`, `undo`, `MEMORY.md` writes, email drafts | Executes with inline Undo | Executes with Undo / draft ID | Executes returning `undo_id` |
| **Tier 2 (Approval)** | Wide edits (`scope="future"\|"all"`), archive/settings, external sends, Skill edits, unannotated `BYO-MCP` writes | `ApprovalRequired` confirm card | `MCPToolset` `elicitation_callback` card | `elicitation/create` (`mode: "form"`); **fail-closed** if client lacks `elicitation.form` |
| **Tier 3 & Secrets** | Statement passwords, OAuth setup, `pii_vault`, erase-everything, future `P11` money movement | Dedicated trusted UI / endpoint | Browser OAuth / trusted UI | `elicitation/create` (`mode: "url"`) to Arno localhost UI; **fail-closed** if client lacks `elicitation.url` |

---

## Agent core, plugins, and 4-lane models

![The agent loop and its guards](diagrams/sd-agent-loop.png)

_Figure: One primary agent loops between the model and tools, bounded by history compaction, a
request limit, model fallback, and user-configured spend tracking ([note](diagrams/sd-agent-loop.md))._

- **Single primary agent:** One PydanticAI `Agent` owns chat, imports, and categorization, using
  selective modular `pydantic-ai-harness` capabilities (`Memory(PostgresMemoryStore)`, compaction,
  `ToolGuardrail`/`Permissions`, `GoogleWorkspace`) where they save code without dictating state.
- **4-lane model access:** (1) Pluggable sanctioned BYOS (`Sign in with ChatGPT` PKCE first; zero
  unsanctioned Claude/Gemini scraping), (2) native PydanticAI BYOK (Google AI Studio, Anthropic,
  OpenAI, DeepSeek, Groq, Mistral, xAI, Bedrock, Vertex), (3) OpenRouter / Pydantic AI Gateway,
  and (4) local runtimes (Ollama, LM Studio, `llama.cpp`, MLX).
- **Cost & cache transparency without arbitrary cutoffs:** UI displays live turn/day/month cost
  (`$0` for BYOS/local), context window %, and prompt-cache state (`hot`/`cold`, hit ratio %).
  Spend caps are user-configurable and overrideable; per-turn loop guards offer a Continue action.
- **Unified Agent Plugins 1.0.0 (`src/arno/plugins/`):** `agent-plugins.org` v1.0.0 packages
  (`plugin.json` + `mcp.json` → PydanticAI `MCPToolset` + `skills/*/SKILL.md` → PydanticAI
  `defer_loading=True` `Capability`). `v1.0` ships Google Workspace over Google's official hosted
  MCP endpoints, Apache-2.0 Core Document Skills (`docx`, `pdf`, `pptx`, `xlsx`), and `+ Add` for
  custom plugins (`BYO-MCP`).

---

## Ground truth, memory, and skills

![The ledger model](diagrams/sd-ledger-model.png)

_Figure: Every real money movement owns balanced `movement_legs`, and every write lands in the undo
log ([note](diagrams/sd-ledger-model.md))._

- **Double-entry core:** Every movement has balanced `movement_legs`, enforced by SQL `CHECK`
  constraints. Every write lands in `undo_log`. `agent_ro` reads curated views with a 2-second
  statement timeout and zero access to auth, `oauth_tokens`, `pii_vault`, or `undo_log`.
- **Bounded declarative memory:** Token-bounded `MEMORY.md` and `USER.md` stored in Postgres via
  `PostgresMemoryStore` (forcing consolidation instead of prompt bloat), paired with pre-compaction
  extraction before lossy history summarization and BM25/Postgres FTS recall over past threads.
  Never duplicates balances or ledger state.
- **Full end-to-end Agent Skills:** Canonical `SKILL.md`, `scripts/`, `references/`, and `assets/`
  live in Postgres (`playbooks`, `playbook_versions`, `playbook_files`) for `pg_dump` durability,
  disclose progressively (`L0` catalog → `L1` `SKILL.md` via `load_capability` → `L2`
  `references/` and sandboxed `scripts/`), and gate edits behind Tier-2 diff approval and rollback.

---

## Tool surface, `json-render`, and artifacts

![Reads compute; every write is a direct call](diagrams/sd-tool-surface.png)

_Figure: Core read and write tools plus web search and plugin MCP tools
([note](diagrams/sd-tool-surface.md))._

- **Core tools & `arno mcp`:** `run_query`, `project`, `run_python`, `record_movements`,
  `correct_movement`, `update_setup`, `undo`, `import_statement`, `categorize_import`, and
  `web_search`/`web_fetch` wrap plain Python in `src/arno/tools/` and `src/arno/ledger/`.
  `arno mcp` exposes the same tools, `arno://` resources, and grounded prompts over `stdio` or
  loopback HTTP under the unified 4-Tier Permission Matrix.
- **`json-render` Generative UI:** Composable Zod component catalog (`@json-render/core` +
  `@json-render/react`) styled with `DESIGN.md` tokens under strict CSP. Interactive controls
  (`{ $bindState }`) trigger named actions that call deterministic FastAPI calculation endpoints,
  keeping zero financial math in client JS.
- **Downloadable artifacts:** Sandbox scripts (guided by Apache-2.0 Core Document Skills) write to
  `/workspace/out/`; the Brain validates every file (live `.xlsx` formula evaluation, `pypdfium2`
  PDF checks, CSV formula-quoting, SVG `<script>` stripping, OOXML checks) before saving to
  Postgres `artifacts` and rendering an inline Download card.

---

## Safety and trust

![Trust boundaries](diagrams/sd-trust-boundaries.png)

_Figure: Untrusted inputs cross explicit boundaries; the Brain holds all secrets outside the
`/workspace/` sandbox ([note](diagrams/sd-trust-boundaries.md))._

- **Brain / Hands split:** FastAPI, Postgres, LLM keys, OAuth tokens, and `pii_vault` stay
  strictly outside `/workspace/`. `MxcWorkspace` (`microsoft/mxc`, MIT — bare-metal `v1.0` &
  `v1.1` Desktop) and unprivileged sibling `DockerWorkspace` (`v1.0` Docker Compose) materialize
  active Skill bundles read-only into `/workspace/skills/` with zero secrets, zero DB route, and
  zero network. `MxcWorkspace` also isolates local `stdio` MCP plugins.
- **Multimodal Reversible PII Vault:** **Microsoft Presidio** (`MIT`) with pluggable local ONNX
  `NlpEngine` presets (benchmarked `ettin-32m-nemotron-pii` vs. `pii-guard` default; opt-in
  `chitragupta-pii-indic`, `GLiNER2`, or regex+DB-only) scrubs **text, digital PDFs, and
  images/scanned PDFs** (`presidio-image-redactor` over local `liteparse`/`ocria-nano` OCR) before
  cloud LLM/Vision calls. Encrypted mappings live in `pii_vault`, outbound payloads log to a
  user-only audit table, and a hard pre-send leak guard blocks un-rehydrated placeholders before
  external writes.
- **Encryption at rest:** OS disk encryption + `restic` off-site backups + **app-level `AES-GCM`
  encryption on secret tables** (`oauth_tokens`, `pii_vault`, API keys), plus optional Percona
  `pg_tde` for Linux Docker VPS self-hosters.

---

## Reliability, observability, and performance budgets

### Turn lifecycle & resilience

- Detached background chat turns with stream replay, `CancellationToken`, `run_started_at` crash
  recovery, `ModelFallback`, and `CommitOutcomeUnknownError` write guards persist unchanged from the
  core platform contract ([`specs/platform.md`](specs/platform.md)).

### 3-layer zero-telemetry observability

1. **Local Flight Recorder (always on, zero network):** `structlog` JSONL logs with W3C `trace_id`
   correlation + OTel `FlightRecorderSpanProcessor` structural waterfall ring buffer (~200 traces;
   no raw prompts/SQL/amounts) + React `ErrorBoundary`, Tauri `tauri-plugin-log`/panic hooks, and
   Capacitor crash logs stored in `<app_log_dir>` (~40 MB cap). Instruments all 8 subsystems:
   HTTP/chat, agent/model calls, tools/permissions, Plugins/MCP, `/workspace/` sandbox, Presidio
   PII stages, memory/compaction, and background jobs/imports/backups.
2. **`arno doctor` & Inspect-Before-Send Support Bundles:** CLI (`arno doctor --bundle`) and
   **Settings → Diagnostics** run health checks and compile a `.zip` after a mandatory local scrub
   (user home paths, secrets, tailnet hostnames, and Presidio + currency scrubbing). Users inspect
   every file and redaction count before saving locally to share on GitHub.
3. **Opt-in OTLP/HTTP:** Setting `OTEL_EXPORTER_OTLP_ENDPOINT` exports full traces to Arize
   Phoenix (`--profile obs`, `ELv2`), `.NET Aspire Dashboard` (`MIT`), Pydantic Logfire, or any
   OTel collector.

### Performance budgets & quality gates

- **Agent latency:** `TTFT <= 2 s`; single-tool lookup median `<= 8 s`; multi-tool/plugin/what-if
  reasoning median `<= 20 s`.
- **Non-agent app latency (60k-movement scale):** REST reads p95 `<= 150 ms`; engine & `json-render`
  recalculations p95 `<= 250 ms`; zero-N+1 SQL (`<= 10` queries/page, `EXPLAIN (ANALYZE, BUFFERS)`
  verified); client `INP <= 100 ms`; Presidio inline text p95 `<= 15 ms`.
- **Evaluations:** Automated `pytest` + `tests/invariants.py` on every commit, `pydantic_evals`
  (`pass^3 >= 90%`, 0 untraced figures) across 3 Full-Life Synthetic Personas, and `$0`
  `presidio-evaluator` PII benchmarks in `evals/`.
