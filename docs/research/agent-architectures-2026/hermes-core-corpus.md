# Hermes Agent: core construction (reference corpus)

Research only. Describes the outside world and sets no Arno requirement. Read from source at
`NousResearch/hermes-agent` commit `29813570` (2026-12-06, `main`, MIT, Python), plus the repo's own
`AGENTS.md` files and `website/docs/developer-guide/`. Numbers (line counts, method counts) are from
that commit.

## Local copy

Read-only checkout **outside Arno**: `J:\Development\agent-references\hermes-agent\`. Never edit,
install or run it. Re-create it with:

```bash
git clone --depth 1 https://github.com/NousResearch/hermes-agent.git J:/Development/agent-references/hermes-agent
```

Start reading at `AGENTS.md` (hub plus routing table), then `agent/AGENTS.md`,
`tui_gateway/AGENTS.md`, `gateway/AGENTS.md`, and
`website/docs/developer-guide/{architecture,agent-loop,programmatic-integration,gateway-internals,gateway-local-sessions}.md`.

## One-paragraph model

Hermes is a Python personal agent. One synchronous `AIAgent` core serves a CLI, an Ink TUI, an
Electron desktop app, a web dashboard, ACP editors, an OpenAI-compatible HTTP API, cron, and a
messaging gateway with 25+ platform adapters. Entry points differ only in how they construct
`AIAgent` and which callbacks they plug in. A long-lived **gateway** process owns the agents,
sessions and adapters, and every client attaches to it. Capability is meant to arrive at the edges
(plugins, skills, service-gated tools), not by growing the core. The Python tree is about 1M lines,
so treat it as a reference for ideas, not a size to copy.

## The core

- `run_agent.py` (1.6k lines) is only the `AIAgent` facade, assembled from mixins. The loop is
  `agent/conversation_loop.py::run_conversation`, split into about 20 `agent/turn_*.py` phase files
  (preflight, request assembly, API call, API error, response check, tool round, overflow,
  truncation, recovery, finalizer).
- The loop is synchronous: a `while` over `max_iterations` (default 500) and an iteration budget,
  with an interrupt flag checked each pass and one grace call. A session-turn lease stops one
  session running two turns at once.
- Messages are OpenAI-format with strict role alternation. The one allowed exception is `/steer`,
  delivered as a standalone user row after a tool result.
- `AIAgent.__init__` takes about 60 parameters: credentials, provider and `api_mode`
  (`chat_completions`, `codex_responses`, anthropic), toolsets, `platform`, `session_id`, budget,
  credential pool, and about 20 callbacks.
- Agent-level tools (`todo`, `memory`, `session_search`, `delegate_task`) are intercepted by
  `agent/tool_executor.py` through a table (`INLINE_TOOL_EXECUTORS`) before normal dispatch.
- Tools self-register at import into `tools/registry.py` (70+ tools, about 28 toolsets). The
  registry handles schemas, dispatch, availability (`check_fn`) and error wrapping.

## Invariants the core is built around

1. Prompt caching is sacred. The system prompt is byte-stable for a whole conversation. Toolsets,
   memories and the prompt are never changed mid-conversation. Compression is the only sanctioned
   cache break. Mid-conversation injection rides a user message or a tool result.
2. The core is a narrow waist. Every tool is sent on every API call, so the bar for a new core tool
   is high. A "footprint ladder" ends with a new core tool as the last resort. A CI snapshot test
   fails when the stock prompt or `tools[]` changes.
3. Core never imports a specific bundled plugin. Plugins use only a published plugin API
   (`hermes_cli/data/plugin_api.json`), enforced by `scripts/boundary_lint.py`.
4. Compression runs in two layers: gateway session hygiene (about 85%) and `ContextCompressor`
   (about 50%). It prunes old tool results first with no LLM call, then writes a structured summary
   with an auxiliary model.

## In the core vs outside it

| Core | Outside the core |
|---|---|
| Turn loop, prompt assembly, compression, provider resolution | Platform adapters (`plugins/platforms/`: Telegram, Discord, Slack, WhatsApp, email, ...) |
| Tool registry and dispatch, tool implementations in `tools/` | Model providers, memory providers, context engines, image, video, web-search and browser backends (all plugins) |
| Approval gate (`approval/`) | Skills (`skills/`, `optional-skills/`) |
| Persistence contracts (`persistence/`, 22 repository protocols) with a SQLite and FTS5 backend | UIs: CLI, Ink TUI, Electron desktop, dashboard, ACP server |
| Cron scheduler (`cron/`) | MCP servers (a catalog) |

Terminal execution backends (local, Docker, SSH, Daytona, Modal, Vercel) are a registry-selected
family, not core logic.

## How the agent runs

- `AIAgent.run_conversation()` is a plain blocking call. The gateway runs it on a worker thread via
  `loop.run_in_executor`, wrapped by `_run_in_executor_with_context` so `contextvars` (profile
  home, secret scope) cross the thread hop.
- Everything else is async: adapters, the HTTP and WebSocket servers, delivery. They reach the
  agent thread through callbacks and thread-safe queues.
- Several tool calls in one response run on a `ThreadPoolExecutor`. One call runs directly.
  Interactive tools (`clarify`) force sequential execution. Results are reinserted in call order.
- **Blocking is the pause mechanism.** An approval or clarify question parks the agent thread on a
  `threading.Event` until the user answers, the wait times out, or the turn is interrupted.
- Who calls `run_conversation`: the messaging gateway, the CLI (in process), the TUI, desktop and
  dashboard (through the gateway), ACP, the API server, cron (fresh agent, no history), and
  subagents (a child `AIAgent` in the same process sharing the iteration budget).

## The gateway (the process that manages agents)

`hermes gateway run` starts a `GatewayRunner` (`gateway/run.py`, about 5k lines, a facade over 100+
`run_*.py` phase files). It can run as a systemd, launchd or Windows scheduled-task service, or
unmanaged. One gateway runs per profile, or one per host when multiplexing is on. Older docs call
it the messaging bot runner. The newer design makes it the **session authority** for every client,
and the separate `tui_gateway` agent runtime is being phased out.

It manages:

- **Adapters:** it connects platform adapters and normalizes events into `MessageEvent`.
- **Authorization:** allowlists and DM pairing decide who may talk to the agent.
  `gateway/approval_actor.py` decides who may answer an approval.
- **Session routing:** a key such as `agent:main:telegram:private:<id>` selects the lane.
  `SessionStore` maps each key to the current `session_id`.
- **Agent cache:** one `AIAgent` per session (`_agent_cache`), with TTL, LRU and memory-pressure
  eviction. Eviction flushes memory first. Reuse keeps the prompt prefix stable.
- **Turn execution:** `TurnRunner` binds callbacks and runs the turn. It handles busy input (steer,
  queue or interrupt) and `/stop`, `/approve`, `/deny`.
- **Message guards:** two guards (adapter, then runner) sit in front of a running session. Approval
  and control commands must bypass both and dispatch inline.
- **Delivery:** replies go back through the adapter. Draft frames must be prefix-stable and the
  final message is declared by the consumer, to avoid duplicate or frozen streams.
- **Background work:** cron ticking, session housekeeping, background-process completions (which
  start new turns), and the kanban dispatcher.
- **Lifecycle:** restart-when-idle, drain, idle exit, update fencing, `code_sha` stamping.

How clients attach:

- `hermes gateway ensure --json` starts or waits for the gateway. Its exit codes separate ready,
  incompatible, unauthorized, timeout, draining and failed. Clients never spawn a private agent.
- A local owner-only control socket answers three public verbs: `identify`, `resolve-profile` and
  `session-ticket` (a single-use ticket).
- The client then opens a WebSocket to `/api/ws` speaking `hermes-gateway-v1`.
  `runtime.describe` advertises capabilities for feature detection.

Durable state (storage stack under [Storage](#storage)):

- Each profile has a `state.db` (SQLite) behind the `persistence/` contracts.
- `session.create` commits the session row, route and a creation receipt in one transaction. A
  repeated `request_id` returns the same session, even after the daemon died.
- Prompts enter a durable per-session FIFO queue. After a restart, never-started work is recovered.
  A turn interrupted after it started becomes `unknown` and pauses that session's queue until a
  client resolves it. This avoids double execution after a crash.
- On reconnect, `open_requests` (pending questions) and `inflight` (the running turn) are returned.

## Storage

- **Engine: SQLite only.** No server database, ORM or vector store appears in `pyproject.toml`. The
  driver is Python `sqlite3`, with `aiosqlite` pinned on Linux. Profile config and data live as plain
  files under `~/.hermes`.
- **Backend-neutral contract.** `persistence/` "never imports a database driver, SQL type or backend
  package". It declares 22 repository protocols (34 `Protocol` classes in all), typed records, an
  error taxonomy (`Conflict`, `FenceStale`, `DiskFull`, `CorruptStoreError`, ...) and capability
  declarations. There is no public unit of work: "atomic transitions are domain operations on the
  owning repository". The SQLite backend lives in `persistence/sqlite/` (`_schema.py`, `_schema_ddl.py`,
  `admin/`), wired together in `persistence_assembly.py`.
- **Search.** SQLite FTS5, including external-content tables (schema v23) with `'optimize'` and
  `'delete-all'` maintenance.
- **Operations.** WAL mode is managed explicitly: the code falls back to `journal_mode=DELETE` where
  WAL cannot be used (cross-VM filesystems) and checks for the SQLite WAL-reset bug. A doctor path
  covers integrity and maintenance.
- **Legacy.** `hermes_state.py` is now a deprecation shim that forwards to the storage interface and
  is due for removal in v0.27.0.
- **Side stores.** Several features keep their own small SQLite files: cron executions, incidents and
  the delivery queue, the kanban database, hosted rooms, and the API server's response store and run
  idempotency store.

## How the core is exposed

In process, the core is driven through callbacks passed to `AIAgent`: `stream_delta_callback`,
`tool_progress_callback`, `clarify_callback`, `step_callback`, `status_callback`, and others. Three
wire protocols sit on top of the same `AIAgent`:

| Protocol | Transport | Consumers | Code |
|---|---|---|---|
| ACP (Agent Client Protocol) | JSON-RPC over stdio | VS Code, Zed, JetBrains | `acp_adapter/` |
| `hermes-gateway-v1` (the "TUI gateway") | newline-delimited JSON-RPC over WebSocket (`/api/ws`, single-use ticket) or stdio | Ink TUI, desktop app, dashboard `/chat` | `tui_gateway/`, `gateway/session_*.py` |
| OpenAI-compatible API | HTTP and SSE (`/v1/chat/completions`, `/v1/runs`, `/v1/runs/{id}/events`, `/v1/runs/{id}/approval`) | Open WebUI, curl, CI | `gateway/platforms/api_server.py` |

Messaging platforms use none of these wires. `gateway/run.py` calls `AIAgent` directly.

### The `hermes-gateway-v1` contract

- Declared in Python under `tui_gateway/contracts/`: one Pydantic model per method params and
  result, per server-to-client request, and per event payload, with `extra="forbid"`.
- `scripts/gen_gateway_contracts.py` generates TypeScript types and an OpenRPC document. A test
  fails when the generated files are stale. The dispatcher rejects unknown parameter keys, and
  under test isolation it raises when a result or event does not match its model.
- Three frame kinds: client-to-server calls, server-to-client requests, and server-to-client event
  notifications (`message.delta`, `message.complete`, `tool.start`, `tool.complete`,
  `request.cancel`, ...).
- Approvals, clarify, sudo and secret prompts are server-to-client JSON-RPC requests. The agent
  thread blocks (`send()` waits on an id such as `srq-7`) until the client answers `{choice}`. A
  client declares once per connection that it answers them (`client.capabilities`), or the request
  fails fast. The server withdraws a question with `request.cancel`.
- Several clients can attach to one live session.

### Approval flow (messaging gateway)

The agent thread enqueues a pending approval and blocks on a `threading.Event`. The user answers
`/approve` or `/deny` in chat, or taps a card. Only the turn's actor or approvers may answer.
`approval/gate.py` owns session state and dangerous-command detection. A consecutive-denial breaker
changes only tool-result text, so it stays cache-safe.

## Web frameworks it uses

Hermes does use web frameworks, in two stacks:

- **FastAPI plus uvicorn** for the dashboard and the `hermes serve` control plane (about 40 router
  files in `hermes_cli/web_routers/`, plus dashboard auth). The `/api/ws` socket sits on Starlette.
  These are optional extras, and the core loop imports none of them.
- **aiohttp** for the OpenAI-compatible API server (`gateway/platforms/api_server*.py`) and for many
  platform adapters.
- The `websockets` library is pinned and used in about 30 files. Flask is not used.

## Weak spots to know when borrowing ideas

- Three wire formats exist because three consumer types needed them, and two web stacks coexist.
- A "canonical" `hermes-gateway-v1` is replacing a legacy method catalog. Per the docs, 119 methods
  are served by the new authority and 160 still go through older handlers, behind a fallback layer.
- Heavy multi-profile machinery (profile scope, secret scope, routing identity, token locks) wraps
  every turn, thread hop, eviction and callback. The docs record a leak found there: eviction under
  the wrong profile once wrote memories into the default profile's store. It exists for multi-user
  and multi-profile hosting.
- Startup and supervision are heavy: `ensure` alone has many failure verdicts (profile mismatch,
  account mismatch, unverified identity, Windows launcher quirks).
- The size is large: `agent/` 180k lines, `gateway/` 150k, `hermes_cli/` 350k, `tools/` 80k,
  `plugins/` 80k, `tui_gateway/` 54k, `persistence/` 57k.

## Candidate takeaways for Arno (judgment, not a requirement)

Worth studying, each cheap on FastAPI and PostgreSQL:

- A typed Pydantic event and approval schema with generated client types, as `hermes-gateway-v1`
  does.
- Session creation made idempotent by a client-supplied request id.
- A durable per-session input queue, with "interrupted turn becomes unknown" crash recovery.
- A reconnect payload carrying open approvals and the in-flight turn.
- Keeping the system prompt byte-stable and routing mid-conversation changes through messages.
- Repository protocols per capability, with atomic transitions as operations on the owning
  repository instead of a shared unit of work. Arno's `tools/` and `ledger/` already follow plain
  functions over the database, so this is only a naming check, not a layer to add.

Probably not applicable to a single-user FastAPI and PostgreSQL app: the control socket and
tickets, `ensure`, multiplexed profiles, service installation, and blocking an agent thread on an
approval (PydanticAI's deferred approvals end the run and resume it instead).

## Not verified

- ACP internals, `gateway/session_authority.py`, `gateway/session_controls.py` and the
  `persistence/authority/` admission code were not read in depth. The admission and recovery
  behavior comes from the docs.
- Method counts come from the docs' generated lists.
- Storage facts come from `pyproject.toml`, `persistence/__init__.py`, file names and grep hits. I did
  not open the SQLite schema or the backend code, and I did not count the per-feature database files.
- No code was run.
