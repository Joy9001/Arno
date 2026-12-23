# OpenClaw: core construction (reference corpus)

Research only. Describes the outside world and sets no Arno requirement. Read from source and docs at
`openclaw/openclaw` commit `b6d856e13` (2026-12-06, `main`, MIT, TypeScript). Line counts are approximate
and exclude tests unless stated. Companion to [`hermes-core-corpus.md`](hermes-core-corpus.md) and
[`codex-core-corpus.md`](codex-core-corpus.md).

## Local copy

Read-only shallow checkout **outside Arno**: `J:\Development\agent-references\openclaw\`. Never edit,
build or run it. Re-create it with:

```bash
git clone --depth 1 https://github.com/openclaw/openclaw.git J:/Development/agent-references/openclaw
```

Start reading at `AGENTS.md` and `VISION.md`, then `docs/concepts/architecture.md`,
`docs/concepts/agent-loop.md`, `docs/concepts/queue.md`, `docs/concepts/session-controller.md`,
`docs/concepts/agent-runtimes.md` and `docs/agent-runtime-architecture.md`. The code path for one turn is
listed under [Code map](#code-map). The docs are long and dense, so read the headings first.

## One-paragraph model

OpenClaw is a personal assistant that lives on your devices and in your messaging apps. Its core is a
single long-lived **Gateway** daemon, one per host, that owns the messaging channels, sessions, agent
runs, cron and state. Clients (macOS app, CLI, web UI) and device "nodes" connect to it over a typed
WebSocket protocol. A run is accepted first (`runId` returned at once), then streamed as events. The
model loop itself is a swappable **runtime**: a built-in loop, a plugin harness such as Codex's
app-server, or a CLI backend. The repo is very large, so treat it as a reference for how a daemon
fences concurrent work, not as a size to copy.

## The core

- **The Gateway** is the process. It "owns all messaging surfaces" (WhatsApp, Telegram, Slack,
  Discord, Signal, iMessage, WebChat), exposes a typed WebSocket API (default `127.0.0.1:18789`), and
  validates frames against JSON Schema. One Gateway per host; it is the only place that opens a
  WhatsApp session. The CLI and apps are thin clients of it.
- **Session** is the unit of conversation. All session state is owned by the Gateway; UI clients query
  it. Direct messages share one rolling "main session" by default (`agent:<agentId>:main`, the Home
  page, "one brain"); groups and rooms are isolated, cron gets a fresh session per run, webhooks are
  isolated per hook.
- **Agent loop** (`docs/concepts/agent-loop.md`) is "the serialized, per-session run that turns a
  message into actions and a reply: intake, context assembly, model inference, tool execution,
  streaming, persistence".
- **Session controller** decides which turn may use a session next. It owns accepted inputs, the
  current turn, a mailbox and admission barriers. Gateway, channel, CLI and Codex runs all enter the
  same mailbox, so changing runtime cannot start a competing turn.
- **Agent runtime vs harness** (`docs/concepts/agent-runtimes.md`): the *runtime* owns one prepared
  model loop (prompt in, native tool calls, finished turn out); a *harness* is the code that provides
  a runtime. Layers are kept apart: provider, model, runtime, channel.
- **Plugins**: "small core, capable plugins". About 198 entries under `extensions/` (providers,
  channels, memory, browser, speech, search) plus about 20 packages under `packages/`.
- **Event streams**: `lifecycle` (`start`, `finishing`, `end`, `error`), `assistant`, `tool`, plus chat
  `delta` / `final` / `error` / `aborted` for chat clients.

## One turn, step by step

1. A client sends the `agent` RPC (or a channel message arrives). The Gateway validates it, resolves
   the session, persists session metadata, and returns `{ runId, acceptedAt }` immediately.
2. `agentCommand` resolves model and thinking defaults, loads the skills snapshot, and calls
   `runEmbeddedAgent`. It emits a fallback lifecycle end or error if the loop did not.
3. `runEmbeddedAgent` reserves the session controller turn *before* global capacity admission,
   resolves model and auth profile, builds the session, subscribes to runtime events, streams deltas,
   and enforces a per-attempt timeout.
4. `subscribeEmbeddedAgentSession` bridges runtime events to the `agent` stream.
5. `agent.wait` returns `{ status: ok|error|timeout, startedAt, endedAt, error? }` for a `runId`. It
   is wait-only: a timeout does not cancel the run, and a repeated wait after the end replays the
   terminal outcome.

## In the core vs outside it

| In the Gateway or directly under it | Outside (plugins, packages, clients) |
|---|---|
| WebSocket protocol, auth, device pairing | Messaging channels and model providers as `extensions/` |
| Session store, session controller, queue and lanes | Memory backends (`memory-core`, `memory-lancedb`, `memory-wiki`), one active slot |
| Agent loop orchestration, tool policy, hooks, compaction | Alternate runtimes: `codex`, `copilot`, `muse` harness plugins; `claude-cli` CLI backend |
| Operator admission and `TurnGrant`, audit ledger | Native apps (`apps/`: macOS, iOS, Android) and the Control UI (`ui/`) |
| Cron, heartbeats, doctor and migrations | Skills (published through ClawHub first, not core) |
| Plugin loader and `openclaw/plugin-sdk/*` contracts | `packages/`: `agent-core`, `gateway-protocol`, `gateway-client`, `llm-core`, `worker-runtime` |

`VISION.md` states the rule: core carries a per-call tax (each core tool, prompt line and config key
reaches every request), so core additions face the strictest scrutiny. New capability goes through the
"capability ladder" in `src/plugin-sdk/AGENTS.md`. `VISION.md` also lists what will not merge for now,
including heavy orchestration layers that duplicate existing agent and tool infrastructure.

## Concurrency and fencing

- **Per-session serialization.** The session controller grants one turn per physical session before
  any global capacity. Channels pick a queue mode over the same ordered inputs:
  - `steer` (default): inject into the active runtime at the next model boundary, or wait if the
    runtime cannot accept it.
  - `followup`: queue for a later turn.
  - `collect`: coalesce compatible queued messages into one turn after a debounce.
  - `interrupt`: abort the active run, then run the newest message.
- **Lanes.** A lane-aware FIFO with a cap per lane. `main` is process-wide for inbound turns;
  sub-agents, cron and background work use other lanes, so background jobs do not block replies.
  Bounded priority aging stops foreground work starving older work.
- **Writer claim.** Before streaming, an admitted run records a durable `activeWriterRunId`. Every
  transcript append or rewrite supplies `expectedWriterRunId`, and the commit transaction checks it.
  A superseded run cannot commit stale transcript data. A state-directory lock stops a second Gateway
  or `openclaw agent --local` from owning the same state.
- **Input durability.** User input sent through `chat.send` is stored in the per-agent database
  *before* the Gateway acknowledges it. After a crash, queued unconsumed inputs replay in FIFO order
  under their recorded sender's current authority; inputs with no recoverable source end with a
  recorded `restart-unrecoverable` cause. A graceful restart marks a running root session for one
  resume input.
- **Idempotency.** `send` and `agent` require idempotency keys; the server keeps a short dedupe
  cache. Resending a committed input does not append a second message or a second reply.
- **Timeouts.** Per-attempt execution budget (default 48 h, each fallback model gets a fresh one),
  model idle timeout, provider HTTP timeout, `agent.wait` (30 s, wait-only). Approval waits pause the
  attempt budget. A tool timeout is reported as outcome unknown, and continuing is a new input, never
  an automatic replay.
- **Stuck-session watchdog.** Classifies `session.long_running`, `session.stalled`, `session.stuck`;
  the controller watchdog requests Stop on the exact operation and keeps writer custody until the
  work actually settles.

## Authority and approvals

- **Decide authority once** (root `AGENTS.md`). `decideOperatorAdmission`
  (`src/gateway/operator-admission.ts`) freezes turn permissions in a `TurnGrant`. In-place retries,
  queued, replayed and recovered work reuse the original authenticated source and its grant. Adding
  live re-checks for already-admitted work needs explicit maintainer buy-in.
- Cancellation revokes the run's tool and approval authority at once. After committed access loss, the
  writer asks the Stop owner to stop work started by that requester.
- Exec approvals are a separate gate (`docs/tools/exec-approvals.md`, not read in detail). Plugin
  hooks `before_tool_call` and `message_sending` can block; `{ block: true }` is terminal.
- Trust model: a shared Gateway is for people who trust each other; mutually untrusted users need
  separate Gateways. Device pairing issues a device token after approval, and loopback connects can
  auto-approve.

## Runtime and harness layering

| | Built-in `openclaw` runtime | Codex app-server harness |
|---|---|---|
| Model loop owner | OpenClaw (embedded runner) | Codex app-server |
| Primary thread state | OpenClaw transcript | Codex thread, with an OpenClaw transcript mirror |
| OpenClaw dynamic tools | native | bridged through the adapter |
| Compaction | OpenClaw or the selected context engine | Codex-native, with OpenClaw notifications |
| Channel delivery | OpenClaw | OpenClaw |

- Two families: **embedded harnesses** run inside OpenClaw's prepared loop (built-in `openclaw`,
  plus plugin harnesses `codex`, `copilot`, `muse`); **CLI backends** run a local CLI process
  (`claude-cli`).
- Selection: model-scoped policy, then provider-scoped policy, then `auto` (a registered harness that
  supports the route, else the built-in). A provider prefix alone never selects a harness. Once a
  harness starts executing, its failures are not replayed through another runtime.
- Design rule from the docs: if OpenClaw owns a surface it can offer normal plugin hooks; if the native
  runtime owns it, OpenClaw needs runtime events or native hooks and mirrors or projects state instead
  of rewriting the runtime's internals.

## Code map

All paths relative to the repo root; line counts are approximate.

| Layer | File | Lines |
|---|---|---|
| Gateway start | `src/cli/gateway-cli/run.ts`, `run-loop.ts` | 891, 1291 |
| Gateway server | `src/gateway/server-start.ts`, `server.ts` | 202, 300 |
| `agent` RPC | `src/gateway/server-methods/agent.ts`, `agent-run-handler.ts` | 114, 75 |
| Turn command | `src/agents/agent-command.ts` | 694 |
| Embedded runner | `src/agents/embedded-agent-runner/run-entry.ts`, `run-orchestrator.ts` | 745, 742 |
| CLI backend branch | `src/agents/embedded-agent-runner/cli-backend-dispatch.ts` | 291 |
| Model loop | `packages/agent-core/src/agent-loop.ts` | 884 |
| Harness registry | `src/agents/harness/` (`builtin-openclaw.ts`, 131) | |
| Session controller | `src/sessions/session-controller.*.ts` (state, mailbox, admission, lifecycle) | |
| Codex harness | `extensions/codex/harness.ts`, `extensions/codex/src/app-server/` | |
| OS service install | `src/daemon/` (launchd and similar; not server logic) | |

The model loop lives in `packages/agent-core`, not under `src/agents`.

## How the core is exposed

| Surface | Transport | Consumers |
|---|---|---|
| Gateway protocol | WebSocket, JSON frames: `req`/`res`/`event`, first frame `connect` | macOS app, CLI, web UI, automations, nodes |
| Typed schemas | TypeBox, generated JSON Schema, generated Swift models | native apps, `packages/gateway-protocol` |
| Local embedded | `openclaw chat`, `openclaw tui --local` run the same runtime in process | developers |
| HTTP | OpenAI-compatible requests, hosted canvas pages on the Gateway port | other tools |
| MCP and ACP | MCP as server and runtime integration; ACP/acpx for external harnesses | other agents |

## Persistence

- State and caches use SQLite; the root `AGENTS.md` forbids new JSON, JSONL or sidecar stores.
  Files are for named user artifacts, imports, exports, attachments, logs and backups.
- Session transcripts append through `SessionManager.appendMessageAsync` under the writer-claim fence.
  Compressed transcript archives and a "cold storage" restore path exist.
- A single-writer SQLite broker orders per-agent mutations, multiplexing independent databases over
  two writer isolates.
- **Engines: SQLite by default, PostgreSQL as a supported alternative.** `package.json` declares
  `databaseEngines: ["sqlite", "postgres"]` and five configurable store families: `state`, `agent`,
  `workboard`, `logbook`, `team-reports`. Schema versions: state 42, agent 47. Drivers: Node SQLite
  (`node-sqlite` wrapper) and `pg` 8.23. Typed queries use `kysely` with generated types
  (`pnpm db:kysely:gen`); a script generates the Postgres schema and a test checks it matches the
  SQLite catalog.
- **PostgreSQL scope** (`docs/gateway/postgresql.md`): PostgreSQL 16 to 19, provisioned for one
  Gateway. The doc says selecting PostgreSQL "does not move every local file into the server".
  A local SQLite "anchor" file still exists beside the server rows, frame files and collection
  scratch stay local, and backups combine local files with a repeatable-read snapshot export of each
  PostgreSQL store. Search ranking and latency are not promised to match across engines.
- **Search and memory:** SQLite FTS5 (BM25) or PostgreSQL native full-text for keywords; vector
  search through embeddings, optionally accelerated by `sqlite-vec` running in a separate read-only
  process. `memory-lancedb` is a separate plugin extension.
- **Layout:** per-agent databases (each agent has its own store, with startup integrity checks and
  admission code in `src/state/`), plus global state.
- **Migrations.** Runtime code reads only the current config schema. When a change invalidates user
  config, the same change ships a `openclaw doctor --fix` migration that detects, explains, backs up
  and rewrites. No long-lived compatibility aliases.

## Weak spots to know when borrowing ideas

- Surface area is enormous: roughly 200 extensions, a Gateway and agent layer in the hundreds of
  thousands of lines, three native apps.
- The docs describe many edge cases in one long page each (timeouts, steering, compaction, recovery).
  That is a sign of accumulated patches around one concurrency core, and the rules list is long.
- The authority model (admission, grants, Stop on access loss, handoffs, lint lists) exists to serve
  shared multi-user Gateways, which Arno does not have.
- Product vocabulary drifts: the "Brain" and "Heartbeat" terms in your survey appear only in prose
  (`main-session.md`, `heartbeat.md`), not as code modules.
- TypeScript, so nothing can be embedded in a Python process. The reusable part is the design.

## Candidate takeaways for Arno (judgment, not a requirement)

- Accept first, then stream: return a run id at once, stream events, offer a wait call that can replay
  the terminal result.
- Idempotency keys on side-effecting calls, with the committed input acknowledged on a retry.
- One serialized turn per session, with a database-level writer claim so a superseded run cannot commit.
- Persist user input before acknowledging it, so a crash does not lose it.
- Freeze a turn's permissions once at its start and carry them through retries.
- Doctor-style migrations in place of long-lived compatibility code.

Probably not applicable: device pairing and nodes, the many channels, shared-Gateway multi-user
authority, the plugin SDK and capability ladder, swappable runtimes, lanes and sub-agent budgets.

## Not verified

- I did not read the bodies of `runEmbeddedAgent`, the session controller, `agent-loop.ts`, the Codex
  harness, or `operator-admission.ts`. Everything above comes from `AGENTS.md`, `VISION.md`, the
  docs named under "Local copy", file names and line counts.
- Directory sizes (`extensions/` entry count, package count, "hundreds of thousands of lines") are
  from `ls`, `wc` and rough line counts that may include generated files. No code was built or run.
- Exec approvals, cron, heartbeat and compaction were not read.
- Storage facts come from `package.json`, `docs/gateway/postgresql.md` (first 40 lines), the backup
  and memory docs, and `src/state/` file names. I did not read the store code, the schemas, or the
  rest of the PostgreSQL guide.
