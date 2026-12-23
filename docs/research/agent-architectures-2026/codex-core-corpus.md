# OpenAI Codex: core construction (reference corpus)

Research only. Describes the outside world and sets no Arno requirement. Read from source at
`openai/codex` commit `57a86aa` (2026-12-06, `main`, Apache-2.0, Rust), plus `codex-rs/docs/protocol_v1.md`,
crate READMEs and module headers. Line counts exclude test files and are approximate. Companion to
[`hermes-core-corpus.md`](hermes-core-corpus.md).

## Local copy

Read-only shallow checkout **outside Arno**: `J:\Development\agent-references\codex\`. Never edit,
build or run it. Re-create it with:

```bash
git clone --depth 1 https://github.com/openai/codex.git J:/Development/agent-references/codex
```

Start reading at `codex-rs/docs/protocol_v1.md` (vocabulary), then
`codex-rs/protocol/src/protocol.rs` (`Op` at line 702, `Event` at 1537, `EventMsg` at 1555),
`codex-rs/core/src/lib.rs`, `core/src/codex_thread.rs`, `core/src/session/turn.rs`
(`run_turn`, `run_sampling_request`), `core/src/tools/orchestrator.rs`, `codex-rs/thread-store/README.md`,
and `codex-rs/app-server/src/in_process.rs`. The repo has no root `AGENTS.md`.

## One-paragraph model

Codex is a Rust agent. A UI-free library, `codex-core`, holds the agent logic. A host talks to it
through a typed queue pair: submissions (`Op`) in, events (`EventMsg`) out. The terminal UI, the
`exec` mode, and an `app-server` (JSON-RPC over stdio, WebSocket or Unix socket, used by the IDE
extensions, desktop app and SDKs) are all hosts of that core. The TUI and `exec` run the same
app-server message processor in process over in-memory channels, so there is one execution
contract. The workspace has about 213 crates, so treat it as a reference for the shape of the
boundary, not a size to copy.

## The core

- `codex-core` (`codex-rs/core/`, about 178k lines) describes itself as "the business logic for
  Codex", designed for the Rust UIs to use. It prints nothing directly (`deny(print_stdout)`);
  output goes through events and tracing.
- Vocabulary (`docs/protocol_v1.md`): **Codex** is the engine, driven by a submission queue (SQ)
  and an event queue (EQ). A **Session** is its configuration and state. A **Task** is Codex
  working on one user input, and a Session has at most one Task at a time. A **Turn** is one cycle
  inside a Task. The doc warns that code may not fully match the spec.
- Main types: `Session` (`core/src/session/`) owns history, settings, MCP connections, environments
  and persistence. `CodexThread` is the handle a host holds (`submit(Op)`, `start_or_steer_turn`,
  `steer_turn`, `has_active_turn`, `suspend_turn_and_shutdown`, `shutdown_and_wait`).
  `ThreadManager` is the registry of live and cold threads (resume, fork, agent-tree shutdown).
- Turn loop (`session/turn.rs`, 4.1k lines): `run_turn` takes the initial input, then repeats a
  sampling request. If the model asks for tool calls, they run and their output feeds the next
  sampling request. A reply with only an assistant message ends the turn. Around it: hooks,
  pre-sampling and auto compaction, retries with a stream-retry state, plan-mode segments, a
  per-turn diff tracker, and a cancellation token.
- Task kinds live in `core/src/tasks/`: regular, compact, review and user-shell.
- Async runtime: Tokio. Input arrives through an input queue, so a host can steer a running turn,
  start one only if idle (`start_turn_if_idle`), or interrupt it.
- Multi-agent: spawned child threads (`agent/`, `AgentControl`) emit collaboration events
  (`CollabAgentSpawnBegin`, `CollabWaitingBegin`, ...).

## In the core vs outside it

| In or directly under the core | Separate crates |
|---|---|
| Session and thread state, turn loop, input queue, steering, interrupt | TUI (`tui/`, about 367k lines), CLI binary (`cli/`, `codex-cli/`) |
| Context management and compaction (`compact*`, including remote compaction v2) | `app-server`, `app-server-protocol`, `app-server-transport`, `app-server-daemon`, SDKs (`sdk/python`, `sdk/typescript`) |
| Tool registry, router, parallel execution, approvals orchestration (`core/src/tools/`) | Sandbox implementations: `sandboxing`, `linux-sandbox`, `bwrap`, `windows-sandbox-rs`, `mxc-sandbox`, `exec-server` |
| Exec policy, guardian approval reviewer, hooks, skills loading, AGENTS.md loading | `execpolicy` rules engine, `apply-patch`, `rmcp-client` (MCP), `model-provider`, `models-manager`, `login` |
| Event mapping, rollout reconstruction | Persistence: `rollout` (JSONL), `state` (SQLite), `thread-store` (the storage trait) |

## How the core is driven (SQ and EQ)

The contract lives in the `protocol` crate (`codex-rs/protocol/src/protocol.rs`).

- `Op` (non-exhaustive): examples are `Interrupt`, `ExecApproval`, `PatchApproval`,
  `ResolveElicitation`, `UserInputAnswer`, `DynamicToolResponse`, `Compact`, `Review`,
  `ThreadSettings`, `TurnSettings`, `RecoverTurn`, `SuspendTurnAndShutdown`, `Shutdown`,
  `RunUserShellCommand`, `RefreshMcpServers`, `ReloadUserConfig`.
- `Event { id, msg: EventMsg }`: `id` is the submission id the event answers. `EventMsg`
  (non-exhaustive) covers lifecycle (`TurnStarted`, `TurnComplete`, `TurnAborted`), output
  (`AgentMessage`, `AgentMessageContentDelta`, `ReasoningContentDelta`, `PlanDelta`), tools
  (`ExecCommandBegin`, `ExecCommandOutputDelta`, `ExecCommandEnd`, `McpToolCallBegin`,
  `PatchApplyBegin`), and requests that need a person (`ExecApprovalRequest`,
  `ApplyPatchApprovalRequest`, `RequestPermissions`, `RequestUserInput`, `ElicitationRequest`).
  `TurnComplete` carries a `response_id` bookmark that can resume or fork a thread.
- **Approvals do not block a thread.** The core emits an approval request event and waits. The host
  answers later with `Op::ExecApproval` or `Op::PatchApproval`. A task is "blocked by user
  approval" in the doc's list of how a Task ends or pauses.
- Policies are enums on the turn: `AskForApproval` (`UnlessTrusted`, `OnRequest`, `Granular`,
  `Never`) and `SandboxPolicy` (`ReadOnly`, `WorkspaceWrite`, `DangerFullAccess`,
  `ExternalSandbox`). An `approvals_reviewer` setting and a `guardian` module add an automatic
  reviewer (`item/autoApprovalReview/*` events).
- `ToolOrchestrator` (`core/src/tools/orchestrator.rs`) "coordinates tool approval, sandbox
  selection, and retries after sandbox denial". Escalating a sandboxed attempt needs a fresh review.
- Types derive `JsonSchema` and `TS`, so schemas and TypeScript types are generated from Rust.

## How the core is exposed

| Surface | Transport | Consumers | Code |
|---|---|---|---|
| In-process | bounded in-memory channels, same typed requests and JSON-RPC result envelope | TUI, `exec` | `app-server/src/in_process.rs`, `app-server-client` |
| App-server | newline JSON-RPC over stdio, WebSocket, Unix socket; remote-control transport | IDE extensions, desktop app, SDKs, other clients | `app-server/`, `app-server-transport/` |
| Managed daemon | long-running app-server whose lifecycle is serialized across CLI runs and the updater | desktop and CLI | `app-server-daemon/` |

### The app-server protocol

- Wire types live in `app-server-protocol` (`src/protocol/common.rs`, `v2/`). Schema export and
  fixture tests exist (`schema_fixtures`, `precomputed_exports`).
- A client sends `initialize`, then `initialized`, and can opt into `experimentalApi` and other
  capabilities.
- The namespaces are `thread/*` (over 100 names: `thread/start`, `resume`, `fork`, `list`,
  `search`, `compact/start`, `queue/*`, `goal/*`, `realtime/*`, ...), `turn/*` (`start`, `steer`,
  `interrupt`, plus `started`, `completed`, `diff/updated`), `item/*` (streamed items and
  deltas), `command/exec`, `fs/*`, `config/*`, `account/*`, `mcpServer/*`, `app/*`.
- Approvals are server-to-client requests: `item/commandExecution/requestApproval`,
  `item/fileChange/requestApproval`, `item/permissions/requestApproval`,
  `item/tool/requestUserInput`, `mcpServer/elicitation/request`. The in-process host never
  silently drops a server request: if it cannot be queued it fails back into the processor so an
  approval cannot hang.
- A managed "human command" checkpoint can require a fresh human decision. Pending prompts use the
  normal approval replay flow when a capable client reconnects, and a command is rejected if no
  capable client is connected.

## Persistence

- `ThreadStore` (crate `thread-store`) is the storage boundary: append canonical history items,
  and write thread metadata through one patch API. `LiveThread` is the handle for an active
  session.
- The local store writes history as JSONL rollout files (`rollout`) and queryable metadata to a
  SQLite state database (`state`). `core` can reconstruct a thread from its rollout.
- `ThreadManager` routes metadata changes for loaded and cold threads through one entry point.
- Other store implementations may live outside the repo.

### Storage stack

- **Engines: JSONL files plus SQLite.** No server database. The SQLite driver is Rust `sqlx` 0.9
  with bundled SQLite (`sqlite-bundled`); `Cargo.toml` pins `libsqlite3-sys` to a version that has the
  WAL-reset corruption fix, and a `clippy.toml` deny list audits the SQLite constructors.
- **JSONL rollout** (`codex-rollout`): the canonical conversation history, one file per thread, with
  recorder, listing, compression and maintenance code. The SQLite `threads` row stores the
  `rollout_path`.
- **SQLite state** (`codex-state`, `codex-rs/state/`): queryable metadata. The first migration creates
  `threads` (id, rollout path, timestamps, source, model provider, cwd, title, sandbox policy,
  approval mode, tokens used, archived flag, git sha, branch and origin URL). Later migrations add
  logs, dynamic tools, memories, agent jobs and memory usage.
- **Migrations:** 64 numbered SQL files in `state/migrations/`, embedded through `sqlx-macros`
  `migrate`. Separate migration folders exist for `goals`, `logs`, `memory`, `queue` and
  `thread_history` (9 files), which suggests several SQLite databases or schemas, not one.
- **Degraded mode:** if SQLite is unavailable, local storage reads the JSONL files and a name index,
  so old or SQLite-less storage keeps working.

## Weak spots to know when borrowing ideas

- Surface area is huge: about 213 crates, `core` at 178k lines, `app-server` at 60k, and
  `app-server-protocol` at 34k, with a very large method catalog and many `experimental` flags.
- The spec trails the code: `protocol_v1.md` says the code may not fully match it, and `Op` and
  `EventMsg` are non-exhaustive and keep growing. Parts of the vocabulary (`Task`, `Turn`) have
  been refined since (`StepContext`, sampling requests, `TurnInput`).
- Platform sandboxes are separate per OS (Seatbelt, bwrap, a Windows sandbox, an `mxc` sandbox),
  plus a remote `exec-server`.
- Two build systems (Cargo and Bazel) are kept in step.
- Because the engine is a Rust library, Arno cannot embed it. The reusable part is the design.

## Candidate takeaways for Arno (judgment, not a requirement)

- One typed submission and event vocabulary for every host, with generated client types. This is
  the part closest to Wave 2 item 1.
- Approvals as an event out and a submission in, correlated by id, not a blocked thread. This is
  stateless-friendly for a FastAPI worker.
- In-process and remote hosts using the same request processor, with only the transport swapped.
- One active turn per session, with explicit steer, queue-if-idle and interrupt operations.
- A narrow storage trait with an append-only history plus a metadata patch API.

Probably not applicable: the per-OS sandbox crates, the daemon and updater machinery, the realtime
and voice namespaces, multi-agent trees, and the hundreds of RPC methods.

## Not verified

- I did not read the bodies of `run_sampling_request` or `try_run_sampling_request`, the app-server
  request processors, or the guardian reviewer.
- The claim that the TUI and the app-server share one message processor comes from the module
  header in `in_process.rs`, not from tracing the call paths.
- The exact `Op::UserTurn` shape in `protocol_v1.md` may be out of date.
- Method counts come from grepping `common.rs` names. No code was built or run.
- Storage facts come from `Cargo.toml`, the migration file lists, `0001_threads.sql` and
  `thread-store/README.md`. I did not check whether the five extra migration folders are separate
  database files, how history is searched, or what the rollout JSONL lines contain.
