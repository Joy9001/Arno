# Architecture

This document explains how Arno's pieces fit together: control and autonomy, the agent loop, ground
truth, tool boundaries, context and memory, trust boundaries, failure recovery, evaluation, and
success measures. Decisions live in [`plan.md`](plan.md); subsystem schemas and contracts live in
[`specs/`](specs/).

![Agentic system design in ten steps](diagrams/sd-framework.png)

_Figure: Arno's architecture across four layers—requirements, the agent's world, trust and
reliability, and operations—with evals feeding back into requirements
([note](diagrams/sd-framework.md))._

## Architecture overview

Arno is a single-user, self-hosted personal finance system built around one FastAPI process and one
PostgreSQL 18 database. Throughput is small, so correctness, auditability, and privacy shape every
boundary.

### Scale assumptions

One person for each instance: 100–500 transactions a month (about 60,000 rows over ten years, well
under 50 MB), 10–50 chat turns a day in one active conversation, and 3–5 statements a month plus a
12-month backfill at setup. Context per turn holds compact summaries and row IDs, never hundreds of
raw rows.

---|---|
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

### Agent versus workflow paths

- **Built-in tasks are workflows:** Due reminders, risk warnings, and pattern checks run as fixed
  code, so monitoring continues when the LLM is unreachable. Scheduled questions, including the
  default weekly briefing, run the agent with the read tools and a per-run request limit, and
  deliver answers to the **Inbox**.
- **Statement imports are code around one extraction step:** The agent writes a script that runs
  in the sandbox; scanned pages use local OCR first and can fall back to vision.
  Code owns decryption, verification checks, reconciliation, review, and commit
  ([`specs/import.md`](specs/import.md#extraction)).
- **Categorization runs post-commit:** Your rules and refunds run first. The main agent then
  labels the remaining payees through `categorize_import`, which labels the ones it is sure of and
  leaves the rest uncategorized with a hint.

### Control inside a chat turn

![Who decides what in one chat turn](diagrams/sd-chat-turn-control.png)

_Figure: The model selects tools and explains results; code enforces rules, computes verdicts, and
gates writes; you confirm risky writes and can undo any write
([note](diagrams/sd-chat-turn-control.md))._

The following table defines who decides each action:

| Model decides | Code decides | You decide |
|---|---|---|
| Which read tool or `run_python` script to run | Category rules for known merchants | Starting or scheduling a turn |
| How to phrase explanations and tradeoffs | Affordability verdict (`yes`, `yes-but`, `no`) | Confirming a wide or account-wide write |
| Whether to propose or save a memory | Write tier and confirm-card gating | Approving or rejecting an import review |
| When to ask a clarifying question | Duplicate-write protection and idempotency | Accepting a recurring-charge proposal |
| | Request limits, timeouts, and the daily spend cap | Undoing any committed write |

### Autonomy by action

| Action | Initiator | Autonomous behavior |
|---|---|---|
| Log or edit a single transaction | You | Writes immediately with an inline undo card |
| Save or update a memory | Agent | Writes immediately with a **Remembered** undo card; undoable |
| Change setup (accounts, schedules, goals, floor) | You | Writes immediately with undo; archiving and settings ask first |
| Import a bank or card statement | You | Stages only; writes nothing until you commit the review screen |
| Run a scheduled question or send a reminder | Schedule | Reads and posts to the **Inbox**; no write tools |
| Detect a recurring charge or price step | Schedule | Raises a proposal; never writes a schedule silently |
| Move money or recommend investments | | Never |

Photos log immediately as one undoable transaction. Setup is agent-led: code computes `setup_gaps`,
and the agent walks through the missing pieces. When data is missing, the agent says so.

---

## Agent core

![The agent loop and its guards](diagrams/sd-agent-loop.png)

_Figure: One primary agent loops between the model and tools, bounded by history trimming, a
request limit, model fallback, and the daily spend cap ([note](diagrams/sd-agent-loop.md))._

- **Single primary agent:** Interactive financial questions are sequential and state-dependent, so
  one plain PydanticAI `Agent` owns chat, imports, and categorization.
- **Tested engine math plus a sandbox:** Projections run in tested Python (`src/arno/engine/`)
  behind `project`. Other arithmetic runs as an agent-written `run_python` script in the `sandbox`.
- **Model roles:** `CHAT`, `VISION`, `STT`, and optional `CHAT_FALLBACK`, each pinned to a dated
  model ID. Replies from a fallback model display a badge.

For capabilities, prompt discipline, and history storage, see
[`specs/harness.md`](specs/harness.md).

---

## Ground truth

![The ledger model](diagrams/sd-ledger-model.png)

_Figure: Every real money movement owns balanced `movement_legs`, and every write lands in the undo
log ([note](diagrams/sd-ledger-model.md))._

- **Double-entry core:** Every movement has balanced `movement_legs`, so the ledger is zero-sum by
  constraint and a balance is a sum of legs.
- **One undo rule:** Every write lands in `undo_log`, and undo replays the snapshot backwards.
- **Named read model:** `agent_ro` reads curated views and ledger tables with a 2-second statement
  timeout and no access to authentication, session, or credential tables.

The schema, engine math, pattern detection, and invariants live in
[`specs/data-and-engine.md`](specs/data-and-engine.md).

---

## Tool surface

![Reads compute; every write is a direct call](diagrams/sd-tool-surface.png)

_Figure: Three read tools and six write tools are direct tool calls, plus web search and fetch
([note](diagrams/sd-tool-surface.md))._

- **3 read tools:** `run_query` (read-only SQL), `project` (the projection engine), and
  `run_python` (a script in the isolated sandbox).
- **6 write tools:** `record_movements`, `correct_movement`, `update_setup`, `undo`,
  `import_statement`, and `categorize_import` execute as normal tool calls with typed Pydantic
  schemas and undo IDs. `correct_movement` with a wide scope and `update_setup` to archive or change
  settings ask for a confirm tap; statement rows commit only from the review card.
- **Web search and fetch:** Native model tools when supported, otherwise local DDGS search and
  SSRF-protected URL fetching. Replies cite search sources as `[n]`.

Every tool contract, input, and output is specified in
[`specs/tools.md`](specs/tools.md).

---

## Context and memory

![What the model sees each turn](diagrams/sd-context-stack.png)

_Figure: Static instructions sit at the cacheable prefix; the dynamic date and categories, history,
and the current turn follow ([note](diagrams/sd-context-stack.md))._

![Two records per thread](diagrams/sd-thread-records.png)

_Figure: Each thread stores both UI messages for display and provider-neutral model history for
continuing runs ([note](diagrams/sd-thread-records.md))._

- **History trimming:** When the last request nears 70% of the context window, a history processor
  blanks older read-tool returns and keeps write-tool returns
  (`trim_old_tool_payloads` in `src/arno/agent/capabilities.py`). The agent reads data fresh with
  `run_query` instead of relying on a snapshot.
- **Typed memories:** Explicit, visible, and undoable; hidden extraction stays parked
  ([`planning/parked.md`](planning/parked.md)).

---

## Safety and trust

![Trust boundaries](diagrams/sd-trust-boundaries.png)

_Figure: Statement text and payee notes cross an explicit untrusted boundary; wide or
account-wide writes require confirmation ([note](diagrams/sd-trust-boundaries.md))._

- **Data, not instructions:** The prompt tells the agent that statement text, payee notes, and
  image text are data. The agent cannot move money, and every write is undoable.
- **Write gating:** `correct_movement` with `scope="future"` or `scope="all"`, and `update_setup`
  with `action="archive"` or `entity="settings"`, require an explicit confirm-card approval
  (PydanticAI's `ApprovalRequired`) before writing. A turn's confirm cards are answered
  all-or-nothing.
- **Isolated code:** `run_python` runs in the `sandbox` container: no internet, no database, no
  secrets.
- **No input redaction:** Nothing scrubs chat text. The prompt forbids repeating a password, PIN,
  OTP, or full card number, and a statement password goes on the import card, never in chat.

Write tiers live in [`specs/data-and-engine.md`](specs/data-and-engine.md#trust-boundaries-and-write-tiers);
the threat model lives in [`specs/platform.md`](specs/platform.md#security-and-threat-model).

---

## Reliability and failure modes

![A turn outlives its connection](diagrams/sd-detached-turn.png)

_Figure: Chat turns run in detached background tasks backed by an in-memory replay buffer, so phone
locks and reconnects do not drop turns or orphan writes ([note](diagrams/sd-detached-turn.md))._

![A chat write cannot land twice](diagrams/sd-duplicate-writes.png)

_Figure: Tool-call idempotency keys stop retried calls, a near-duplicate check prompts before
repeating recent manual entries, and statement reconciliation deduplicates later
([note](diagrams/sd-duplicate-writes.md))._

### Turn lifecycle and persistence

- **Detached execution:** A chat turn runs in its own server task and buffers stream chunks.
  Reconnecting calls `GET /api/chat/{thread}/stream` to replay the live stream; stopping calls the
  dedicated cancel endpoint (`CancellationToken`). One thread lock serializes concurrent sends.
- **Consistent persistence:** Finished, stopped, and failed turns all save both the UI transcript
  and `model_history`, so later turns see any write that landed. A `run_started_at` marker detects
  hard crashes at boot and inspects `undo_log` to report whether any write landed.
- **Idempotency:** Each UI message ID starts at most one turn, and open confirm cards persist in
  `model_history` across restarts.
- **Graceful shutdown:** Shutdown drains active turns for 20 seconds, then cancels the rest inside
  Docker's 30-second `stop_grace_period`.

### Model and tool resilience

- **Model errors and timeouts:** `ModelFallback` (`sticky=False`) switches to the configured backup
  endpoint after SDK retries and returns to the primary model on the next step. Streaming requests
  use a 600-second inter-chunk idle timeout (`timeout=600`); usage limits (`request_limit=40`)
  bound total steps rather than wall-clock turn timers. A fallback wrapper checks
  `CHAT_FALLBACK_CONTEXT_WINDOW` before sending so small local backups do not silently truncate.
- **Tool errors:** `on_tool_execute_error` turns unexpected exceptions into safe tool results and
  logs full details to traces. Both toolsets carry a 120-second timeout, and `run_python` passes
  the sandbox a 90-second one.
- **Minute loop:** One asyncio loop in the API process fires due scheduled questions and the daily
  tasks. State stays in Postgres, so a restart claims each question once.

### Graceful degradation

The following table shows what remains available during component outages:

| Outage | Available functionality | User-visible behavior |
|---|---|---|
| Primary LLM | Full functionality on configured backup model | Replies carry a fallback badge |
| All LLMs | Panels, undo, reminders, risk checks; uploads stay saved | Plain "couldn't answer" message |
| Vision or STT | Uploaded file or recording is preserved | Retry card |
| PostgreSQL | None | Plain "database unreachable" with zero LLM spend |
| Backup target | Everything except off-site sync | Alert in **Inbox** after 48 hours |

---

## Evals and observability

![Three layers measure the agent](diagrams/sd-measure-layers.png)

_Figure: Deterministic tests guard every commit, `pydantic_evals` scores model behavior (failed
transcripts go to `evals/results`), and opt-in Phoenix traces observe live turns
([note](diagrams/sd-measure-layers.md))._

1. **Automated tests (every commit, zero model calls):** `pytest` over real Postgres with
   non-loopback sockets blocked, plus financial invariants (`tests/invariants.py`) and web tests.
2. **Agent evaluations (on model, prompt, or tool changes):** `pydantic_evals` runs 87 cases
   across five categories (answers, writes, honesty, never moving money/passwords, and long
   threads) on cloned demo databases with `repeat=3` (`pass^3`); see
   [`evals/README.md`](../../evals/README.md).
3. **Runtime traces (opt-in):** OTLP/HTTP export to stock Arize Phoenix under the `obs` profile,
   off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set
   ([`operations/observability.md`](operations/observability.md)). Model cost is a separate
   Postgres usage log with one shared daily cap ([`specs/cost-tracking.md`](specs/cost-tracking.md)).

---

## Interfaces and deployment

![One way in, and only two ways out](diagrams/sd-deployment.png)

_Figure: All traffic enters through `tailscale serve` to loopback; only configured LLM requests,
encrypted off-site backups, and optional webhook pings leave the host
([note](diagrams/sd-deployment.md))._

- **Web interface:** Agent-first SPA with six destinations (**Ask**, **Chats**, **Money**,
  **Activity**, **Recaps**, **Settings**) ([`specs/web-interface.md`](specs/web-interface.md),
  [`DESIGN.md`](../../DESIGN.md)).
- **Compose stack:** `db`, `api`, and `sandbox`, plus optional `local-llm` (Ollama) and `obs`
  (stock Phoenix) profiles. The `sandbox` is built locally, read-only and resource-capped, on an
  internal network reachable only from `api`. The API runs the daily backup, and all host ports bind
  to `127.0.0.1` ([`operations/self-hosting.md`](operations/self-hosting.md)).

---

## Success measures

The following targets define what "working" means across agent evals, categorization,
and daily use (`pass^3` counts a case only when all three trials pass):

| Dimension | Measurement | Target |
|---|---|---|
| Answers and writes | Agent eval suite (`pass^3`) | 90% or higher |
| Honesty when data is missing | Agent eval suite (`pass^3`) | 95% or higher |
| Number traceability | Target carried by the prompt and `evals/cases.py`; no code checks replies | Every figure traces to tool output |
| Never-move and long threads | Agent eval suite (`pass^3`) | 90% or higher |
| Category accuracy | Share of LLM-assigned categories left uncorrected in `undo_log` | 90% or higher |
| Daily reliability | Four weeks of daily owner use without spreadsheet or mental-math fallback | Required ship gate ([`plan.md`](plan.md#what-shipped-means)) |
