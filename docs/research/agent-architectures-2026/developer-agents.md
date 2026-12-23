# Developer AI Agents

This document examines six production software-engineering agents—Claude Code, OpenAI Codex,
Cursor, GitHub Copilot, JetBrains Junie, and Google Antigravity—covering their end-to-end
architectures, the engineering problems each encountered, how their designs solved those problems,
and why they succeeded or traded off complexity. Citations resolve in [`sources.md`](sources.md).

---

## 1. Claude Code (Anthropic)

### End-to-end architecture

[View architecture diagram: Claude Code](diagrams/claude-code.html)

Claude Code is a terminal- and IDE-native agent harness built around a purposefully simple
turn-based async generator loop (`prompt -> model -> tool call -> result -> repeat`). Rather than
interposing a heavy multi-step planner framework, the harness keeps the model as the primary
decision-maker while surrounding it with deterministic infrastructure:

- **Prefix-stable inference:** System instructions, tool schemas, and repository guidelines sit in
  an append-only prefix tagged with `cache_control` markers, achieving 90–97% KV-cache reuse across
  long coding sessions.
- **Execution concurrency:** Read-only tools (`Read`, `Glob`, `Grep`) execute in parallel and return
  a combined result batch, whereas state-mutating tools (`Edit`, `Write`, `Bash`) execute
  strictly sequentially to prevent filesystem race conditions.
- **OS-level sandboxing:** Terminal commands execute inside Anthropic's open-source
  `@anthropic-ai/sandbox-runtime` (`srt`), which applies macOS `Seatbelt` profiles and Linux
  `bubblewrap` (`bwrap`) plus network proxy rules without requiring a container daemon.
- **Subagents and hooks:** Scoped subagents run in clean context windows (optionally in isolated git
  worktrees) and cannot spawn nested subagents, preventing recursive context or cost explosions.

### Core problems faced

1. **Tool-schema bloat:** Large MCP registries consume 50,000+ tokens before a task even starts,
   crowding out code context and degrading tool selection.
2. **Approval fatigue:** Prompting engineers on every read or benign shell command causes reflexive
   clicking, defeating security boundaries.
3. **Context exhaustion in long sessions:** Naive conversational summarization drops exact file
   paths, compiler flags, and stack traces needed for debugging.

### How the architecture solved them

- **Deferred Tool Search (`defer_loading: true`):** Only core tools and a Tool Search tool load
  upfront; specialized MCP tools are discovered and injected on demand without mutating the cached
  system prefix.
- **Tiered auto-compaction:** Before summarizing older turns, the harness prunes stale tool outputs
  first, distills file paths and error traces into structured state, and summarizes raw dialogue
  last.
- **Hooks and permission modes:** Deterministic lifecycle hooks intercept tool calls at loop
  boundaries for auditing or blocking, while `sandbox-runtime` confines `Bash` writes and network
  egress so safe operations run without interactive prompts.

### Why it succeeded and trade-offs

Claude Code succeeded because it avoided over-engineered orchestration graphs in favor of a
cache-friendly single loop, fast parallel reads, and OS-native sandboxing that feels instant on a
developer laptop. Its main trade-off is that terminal-first local execution still assumes a
developer-literate user who understands git worktrees and permission modes—the exact gap Anthropic
later addressed for non-engineers with Claude Cowork.

---

## 2. OpenAI Codex (`openai/codex`)

### End-to-end architecture

[View architecture diagram: OpenAI Codex](diagrams/openai-codex.html)

OpenAI decoupled the Codex runtime from any single editor or CLI by building an open-source Rust
engine (`codex-rs`) centered on `codex-core` and a bidirectional JSON-RPC server (`codex
app-server`). Every client surface—the Codex CLI, VS Code and JetBrains extensions, desktop app,
and web runtime—speaks the same 120+ message protocol over `stdio` JSONL locally or WebSockets in
hosted environments.

- **Control plane (`codex-core`):** Manages threads, turns, mid-turn steering, cascading `AGENTS.md`
  instruction maps, approval policies, and MCP tool routing.
- **Structured editing (`apply_patch`):** Instead of rewriting entire files or fragile line-number
  diffs, the model emits structured `apply_patch_call` diffs validated by `ApplyPatchRuntime`.
- **Sandboxing:** Enforces OS-native boundaries via macOS `Seatbelt`, Linux `bwrap`, and
  `codex-windows-sandbox-setup.exe` on Windows, with configurable read-only/network profiles.

### Core problems faced

1. **UI-coupled agent logic:** Re-implementing threads, auth, streaming, and approval gates across
   CLI, IDE extensions, and cloud runners creates behavioral drift.
2. **Monolithic `AGENTS.md` failure:** OpenAI's own *Harness engineering* study documented that a
   single giant instruction file crowds out task context, turns every rule into noise, rots quickly,
   and resists mechanical checks.
3. **Long-horizon token saturation:** Multi-hour autonomous runs exceed context limits when raw tool
   outputs accumulate.

### How the architecture solved them

- **`app-server` protocol:** Centralizing `codex-core` behind one JSON-RPC boundary guarantees
  identical approval, auth, and streaming behavior across every client.
- **`AGENTS.md` as a table of contents:** A ~100-line `AGENTS.md` acts as a map pointing into a
  structured, CI-linted `docs/` tree and checked-in execution plans, paired with per-worktree local
  dev environments and automated test/browser feedback loops.
- **Server-side `/compact`:** At roughly 90% context utilization, Codex invokes a dedicated
  server-side compaction primitive on the Responses API to compress history while preserving active
  reasoning and milestones.

### Why it succeeded and trade-offs

Codex's harness separation turned an internal coding CLI into a portable agent runtime capable of
running 6+ hour autonomous sessions and powering third-party clients. The trade-off is protocol
surface maintenance (120+ message types in `app-server`) and the reality that server-side
compaction abstracts away raw transcript details, making post-hoc debugging harder without separate
trace logs.

---

## 3. Cursor (Anysphere)

### End-to-end architecture

[View architecture diagram: Cursor](diagrams/cursor.html)

Cursor combines a customized IDE client with high-throughput cloud inference and retrieval
infrastructure built specifically to eliminate edit latency and stale codebase context:

- **Index synchronization:** The client computes SHA-256 Merkle trees of workspace files and syncs
  diffs every few minutes to **Turbopuffer** (an object-storage-native vector store backed by S3/GCS)
  paired with AST chunking and sparse n-gram indexes for hybrid search.
- **Speculative Edits (Fast Apply):** Treats the developer's existing file as a deterministic draft
  token stream and verifies unchanged spans in parallel, reaching ~1,000 tokens/sec (9x–13x faster
  than autoregressive generation).
- **Shadow Workspace:** An isolated background workspace with live Language Server Protocol (LSP)
  diagnostics lets agents test multi-file edits and catch type or lint errors before touching the
  user's active editor buffer.
- **Composer MoE & Background Agents:** RL-trained Mixture-of-Experts models with self-summarization
  coordinate multi-file edits locally or inside async cloud sandboxes.

### Core problems faced

1. **Large-monorepo indexing cost:** Uploading and re-embedding tens of thousands of files on small
   edits saturates bandwidth and traditional in-memory vector databases.
2. **Slow, error-prone file application:** Standard line-diff patching fails on multi-hunk edits,
   while full-file autoregressive rewrites feel sluggish.
3. **Context rot from bulky tool payloads:** Dumping full terminal logs, MCP schemas, and chat
   histories upfront degrades model attention.

### How the architecture solved them

- **Merkle trees + Turbopuffer:** Hash-tree diffing cuts re-uploads to $O(k \log n)$ changed files,
  and object-storage-backed vector namespaces reduced Cursor's vector storage cost by an order of
  magnitude.
- **Dynamic Context Discovery:** Long shell/MCP outputs spill to local files that the agent reads
  selectively (such as tailing logs), MCP tools expose only names until needed, and full chat logs
  stay on disk behind summaries.
- **Shadow Workspace verification:** Agents iterate against real compiler/LSP diagnostics without
  disrupting the developer's foreground editor.

### Why it succeeded and trade-offs

Cursor won developer adoption by obsessing over **perceived latency** (Merkle sync, Speculative
Edits) and **silent correctness** (Shadow Workspace LSP checks). The trade-off is heavy cloud
infrastructure complexity—custom inference partnerships, proprietary MoE RL training, and remote
codebase indexing that privacy-sensitive or self-hosted users may reject.

---

## 4. GitHub Copilot (Agent Mode & Coding Agent)

### End-to-end architecture

[View architecture diagram: GitHub Copilot](diagrams/github-copilot.html)

GitHub Copilot splits agentic work into two planes backed by a shared LLM router and Model Context
Protocol (MCP) governance layer:

- **Synchronous IDE Agent Mode:** Runs inside VS Code, JetBrains, Xcode, and Eclipse, orchestrating
  `read_file`, `edit_file`, and `run_in_terminal` tools in a live pair-programming loop with local
  test/lint feedback.
- **Asynchronous Coding Agent:** Triggered by assigning a GitHub Issue or PR mention; provisions an
  ephemeral **GitHub Actions VM**, checks out the repository onto an isolated branch, runs an
  autonomous edit-and-test loop, opens a draft pull request, and destroys the VM.

### Core problems faced

1. **State drift and credential leakage in cloud runs:** Persistent worker hosts risk cross-task
   contamination and secret exfiltration when agents execute arbitrary package scripts.
2. **Unrestricted internet egress:** Malicious dependencies or indirect prompt injections in issues
   can attempt data exfiltration over outbound HTTP.
3. **Enterprise governance over tools:** Teams need strict control over which external APIs an
   autonomous agent can query.

### How the architecture solved them

- **Ephemeral Actions VMs:** Every cloud session starts from a clean compute container and is wiped
  completely upon completion or failure, leaving only a Git branch.
- **Egress firewall + push protection:** Outbound network access is filtered to allowlisted
  registries and GitHub APIs, while secret scanning blocks plaintext tokens from entering diffs.
- **Repo-scoped MCP allowlists and PR gates:** The GitHub MCP server defaults to target-repository
  scope, organizations enforce MCP allowlists, and the agent can never push directly to protected
  production branches.

### Why it succeeded and trade-offs

Copilot's dual-plane design fits naturally into existing enterprise Git and CI/CD trust boundaries:
GitHub Actions already had organizational runners, firewalls, and PR review gates. The trade-off is
cold-start latency on Actions VMs for async tasks and tighter cloud lock-in to GitHub's platform
controls.

---

## 5. JetBrains Junie (Matterhorn)

### End-to-end architecture

[View architecture diagram: JetBrains Junie](diagrams/jetbrains-junie.html)

JetBrains Junie is powered internally by the **Matterhorn** modular architecture (`matterhorn.core`,
`matterhorn.ej-core-ide`, `matterhorn.ej-core-a2a.server`, `matterhorn.ej-ui`), bridging an
autonomous planning-and-verification loop directly into JetBrains IDEs and a standalone CLI:

- **PSI/AST IDE bridge (`ej-core-ide`):** Plugs into the host IDE's Program Structure Interface
  (PSI), Virtual File System (VFS), type hierarchies, and import graphs instead of relying purely on
  regex text search.
- **Model router:** Decouples reasoning tiers so complex upfront planning uses frontier models,
  mechanical edits route to *Junie Lite*, and privacy-focused setups run *Junie Local* on local
  GPUs/Apple Silicon.
- **Closed-loop runner:** Executes coordinated multi-file refactors and immediately runs JUnit,
  PyTest, compiler checks, or UI `/demo` checks, feeding stack traces back into Matterhorn.

### Core problems faced

1. **Hallucinated multi-file refactors:** Text-only coding agents miss call sites, break package
   visibility, or misread overloaded symbols in strongly typed codebases.
2. **Cost and quota overhead on routine edits:** Running frontier reasoning models for every
   mechanical change inflates latency and token spend.

### How the architecture solved them

- **Semantic PSI queries:** Matterhorn inspects exact symbol definitions, usages, and compiler
  diagnostics before and after edits via `ej-core-ide`.
- **Tiered and local model routing:** Heavy planning stays on frontier models while smaller or
  local models handle routine steps.

### Why it succeeded and trade-offs

Junie's deep semantic integration makes it unusually reliable on large Java, Kotlin, Python, and
TypeScript refactors where text search alone breaks down. Its trade-off is tight coupling to the
JetBrains IDE indexing lifecycle (cold PSI indexing overhead) and a complex multi-module JVM plugin
footprint.

---

## 6. Google Antigravity

### End-to-end architecture

[View architecture diagram: Google Antigravity](diagrams/google-antigravity.html)

Google Antigravity treats software engineering as multi-surface mission control rather than inline
autocomplete, spanning a standalone Agent Manager desktop app, the Antigravity IDE, editor
extensions, and a CLI/SDK:

- **Agent Manager & Coordinator:** Supervises parallel local or remote agent tasks across
  repositories, shifting human interaction from individual tool approvals to milestone-level
  steering.
- **Modular subagents:** A parent Coordinator delegates clean-context work to specialized subagents
  including `research` (read-only codebase/web exploration) and `browser` (UI playtesting inside a
  live webview/Chrome DevTools pane), with workspace modes (`inherit`, `share`, or `branch` git
  worktrees).
- **Artifacts layer:** Agents emit structured deliverables—implementation plans, code diffs,
  diagrams, screenshots, and video recordings—where humans leave inline review comments to steer
  execution.

### Core problems faced

1. **Context pollution from exploration and browser DOMs:** Web inspections, console logs, and broad
   codebase searches rapidly flood the main reasoning window.
2. **Opaque long-horizon execution:** Reviewing hundreds of raw shell/tool events is exhausting and
   misses visual UI regressions.

### How the architecture solved them

- **Role-isolated subagents:** `research` and `browser` subagents absorb noisy read/DOM loops in
  separate contexts and return concise verified summaries or screenshots.
- **Verification Artifacts:** Requiring browser screenshots, console/network checks, and editable
  Markdown plans turns human oversight into fast asynchronous review.

### Why it succeeded and trade-offs

Antigravity demonstrates that **verification proof (screenshots, test outputs, editable plans)** is
the right abstraction for human trust in autonomous agents. Its trade-off is coordination overhead:
when subagents duplicate context or work across branched workspaces, merging edits and keeping
parent-child state synchronized adds system complexity.
