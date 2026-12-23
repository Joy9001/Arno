# Synthesis and Wave 2 Agenda for Arno

This document synthesizes the cross-cutting architectural laws and failure modes observed across
all 14 surveyed production agents and translates them into a concrete six-item discussion agenda for
Wave 2 of Arno's Architecture Design Review. Citations resolve in [`sources.md`](sources.md).

[View cross-cutting synthesis diagram: Isolation, Determinism, and Arno](diagrams/synthesis-isolation-and-control.html)

---

## Eight convergent architectural laws

Across developer, personal, generalist, and regulated vertical agents, the systems that succeeded in
production converged on eight structural patterns:

1. **One simple write loop plus scoped read/verify subagents.** Claude Code, OpenAI Codex, Manus,
   and Cognition's Devin all converged on a single-threaded primary agent loop for state mutations,
   reserving subagents for read-only exploration (`research`), UI verification (`browser`), or
   non-overlapping git worktrees without recursive spawning.
2. **Prefix-stable KV-cache engineering and deferred tool discovery.** Because agentic turns run at
   ~100:1 input-to-output token ratios, Claude Code (`cache_control` + `defer_loading` Tool Search),
   Manus (append-only prefix + logit masking), and Cursor (selective MCP schema loading) never
   mutate static prompt prefixes mid-session.
3. **Filesystem or database as external memory plus tiered compaction.** Instead of stuffing raw logs
   or full histories into prompts, Cursor spills tool outputs to files, Hermes combines `MEMORY.md`
   with SQLite `FTS5`, Claude Code prunes stale tool outputs before summarizing, and Codex invokes
   server-side `/compact` near 90% capacity.
4. **One headless engine protocol serving multiple surfaces.** Codex (`codex-core` behind JSON-RPC
   `app-server`), Hermes (`AIAgent` behind CLI/ACP/Gateway), and OpenClaw (Gateway + Brain) keep
   execution logic, auth, and approvals in one headless core rather than duplicating them per UI.
5. **Real OS/VM isolation matched to user technicality.** Developer tools use lightweight OS
   sandboxes (`Seatbelt`, `bwrap`, `sandbox-runtime`, Windows sandbox), cloud runners use ephemeral
   VMs (GitHub Actions, Firecracker `SPACE`), and consumer knowledge-work tools like Claude Cowork
   use full local VMs (`AVF` / `Hyper-V` + `VirtioFS`) so non-technical users never judge raw shell
   commands.
6. **Untrusted-data separation and multi-layer prompt-injection defense.** OpenClaw's real-world RCE
   and memory-poisoning disclosures and Perplexity's CometJacking findings show that natural
   language cannot cleanly separate code from data; safe systems pair semantic classifiers
   (`BrowseSafe`), short-lived proxy tokens (`SPACE`), and human takeover gates (`Watch Mode`).
7. **Reviewable artifacts and closed-loop deterministic verification.** Trust comes from proof:
   Antigravity Artifacts (plans, diffs, screenshots), Cursor Shadow Workspace LSP checks, Junie
   PSI/AST + test loops, Sierra's `tau-bench` database-state assertions, and Harvey's Citation
   Source Verifier.
8. **Procedural Skills and bounded memory over fine-tuning.** Claude Code/Cowork (`docx`/`xlsx`/
   `pdf`/`pptx` Skills), Hermes (self-authored Skills + `MEMORY.md`), and Devin (Playbooks) adapt
   rapidly across frontier model releases by storing workflows as inspectable Markdown and scripts
   rather than baking behavior into model weights.

---

## Five recurring failure modes

The surveyed systems repeatedly encountered five failure modes whenever boundaries were relaxed:

| Failure mode | Where observed | Root cause | Structural fix |
|---|---|---|---|
| **Approval fatigue** | Claude Code, early desktop agents | Asking humans to approve routine reads or benign shell commands | Sandbox writes/egress at OS level; reserve prompts for high-impact tiers |
| **Context rot & cache busting** | Manus, Codex (`AGENTS.md`), Cursor | Dynamic timestamps, upfront 50k-token MCP dumps, monolithic rule files | Static prefix, deferred tool loading, file-backed outputs, ~100-line TOC |
| **Multi-agent write drift** | Cognition Devin, early parallel swarms | Concurrent writers making conflicting implicit design choices | Single-threaded write owner; read-only or worktree-isolated subagents |
| **Cross-boundary prompt injection** | OpenClaw, Perplexity Comet | Untrusted web/email data entering the same loop as persistent memory and host shell | Sandbox execution, proxy tokens, classifiers, and Tier-2/3 human gates |
| **Non-deterministic policy breaches** | Sierra finance CX, Harvey legal | Relying on LLM memory/math instead of deterministic code and citation checks | Code-computed math, real-time policy supervisors, DB-state evals |

---

## Wave 2 architecture discussion agenda for Arno

Wave 1 locked Arno's core backbone (FastAPI Brain + PG18 + PydanticAI + `MxcWorkspace`/`DockerWorkspace`
+ `agent-plugins.org` v1.0.0 + Presidio PII Vault + 4-Tier Permission Matrix + `json-render`). The
following six questions form the Wave 2 drill agenda, each traced to [`product-spec.md`](../../arno/planning/product-spec.md)
(`P1–P11`) with explicit **"Don't build it"** and **"Plain code"** options per [`AGENTS.md`](../../../AGENTS.md).

### 1. Headless control protocol across `v1.0` Web, `v1.1` Desktop, `v1.2` Mobile, and `arno mcp` (`P1–P11`)

Codex's `app-server` and Hermes's Gateway succeed by exposing one versioned thread/turn/approval
contract to every UI. Arno already plans one FastAPI Brain serving Web/PWA, Tauri Desktop,
Capacitor Mobile, and `arno mcp`. Wave 2 must lock the exact streaming event, `ApprovalRequired`,
and MCP `2026-07-28` elicitation envelope so mobile/desktop/MCP clients do not drift.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Keep ad-hoc REST + SSE routes for Web UI and separate `arno mcp` handlers | Works for `v1.0` Web only; breaks or diverges when `v1.1` Desktop, `v1.2` Mobile, and `arno mcp` share approvals and `json-render` |
| **Plain code (recommended)** | Thin typed Pydantic event/approval schema in `src/arno/api/` shared by `VercelAIAdapter` SSE and `fastmcp` elicitation | ~150 lines of shared Pydantic models; zero new services or external brokers |
| **Full JSON-RPC daemon** | Separate Codex-style Rust `app-server` subprocess | Unnecessary process hop and schema duplication for single-user FastAPI |

### 2. Browser automation (`P7`) and indirect prompt-injection defense (`P5`, `P7`)

OpenClaw and Perplexity Comet proved that reading untrusted web DOMs or emails alongside
authenticated tools enables exfiltration and memory poisoning. ChatGPT Agent's Watch Mode/Takeover
and Perplexity's `BrowseSafe` + proxy tokens show the mitigation stack for Arno's `P7` bank/tax
portal chores and Gmail/Calendar plugins.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Defer `P7` browser chores; keep `P1–P5` API/file ingestion only | Zero browser attack surface in `v1.0`; delays `P7` portal automation until Wave 2 |
| **Plain code (recommended)** | Scoped Playwright/browser subagent in `MxcWorkspace` with domain allowlist, Watch Mode / Takeover pause on auth/payment/OTP, and strict provenance tagging (`untrusted`) blocking silent memory/ledger writes | Reuses existing 4-Tier Permission Matrix and `MxcWorkspace`; requires explicit UI takeover pane |
| **ML DOM classifier (`BrowseSafe`-style)** | Local fine-tuned multi-view injection classifier on every page load | Extra model weight/latency overhead; evaluate only if Wave 2 `P7` evals show Tier-2/3 gates are insufficient |

### 3. Deterministic financial verification and `tau-bench`-style evals (`P2`, `P4`, `P6`, `P9`, `P11`)

Sierra's `tau-bench` grades final database state and policy adherence rather than prose quality, and
Harvey links every extracted claim to its source paragraph. Arno's `P6` (`CAS`/AMFI `XIRR`), `P9`
(Income-tax Act, 2025), and `P11` (payment intents) require the same invariant: zero unverified
calculations or ungrounded policy claims.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Rely on prompt rules and ad-hoc unit tests | Risks silent drift between `run_query`, `P6`/`P9` calculators, and agent summaries |
| **Plain code (recommended)** | Pure Python deterministic calculators (`P6` XIRR, `P9` tax) + `pydantic_evals` cases that assert exact PG18 post-state, citation IDs, and `<= ₹1` math tolerance | Zero new frameworks; fits existing `tests/invariants.py` and 3 Full-Life Personas |
| **External supervisor LLM** | Second LLM checking every reply before streaming (Sierra Supervisor style) | Doubles latency (`TTFT`) and token spend; violates Arno's latency budget |

### 4. Long-horizon memory, Skills lifecycle, and KV-cache prefix stability (`P1–P8`)

Manus, Claude Code, and Cursor show that mutating tool schemas or injecting dynamic state into the
prompt header destroys KV-cache hit rates (raising latency and cost). Wave 2 should verify Arno's
prompt layout so `MEMORY.md`/`USER.md`, `FTS5` recall, and `agent-plugins.org` Skills (`defer_loading`)
append after a locked static prefix.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Keep current dynamic prompt assembly without prefix pinning | Higher token cost and slower `TTFT` on multi-turn sessions; cold cache state |
| **Plain code (recommended)** | Lock static system prompt + core tool schemas in cacheable prefix; inject dynamic `MEMORY.md`, `FTS5` hits, and deferred Skill `SKILL.md` bodies at the conversation tail | Zero new deps; directly improves `TTFT <= 2 s` and cache hit ratio telemetry |
| **Logit masking** | Token-level decoding state machine (Manus style) | Unsupported across heterogeneous BYOK/BYOS APIs (Anthropic/OpenAI/Ollama) |

### 5. Artifact verification and Agent vs. No-Agent scheduled runs (`P5`, `P8`)

Hermes Agent runs verified recurring checks in **No-Agent mode** at \$0 LLM cost and escalates to
**Agent mode** only when anomalies appear, while Antigravity treats structured Artifacts as the
reviewable unit of trust. Arno can pair deterministic PG18/NumPy cron checks with structured
`json-render` + validated `/workspace/out/` artifacts.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Wake the full LLM on every scheduled check | Wastes user API budget on routine bill/balance checks |
| **Plain code (recommended)** | Default fixed-code PG18/NumPy jobs (`No-Agent` tier) that emit inbox cards or trigger an Agent turn only on threshold breach or weekly briefing, plus Brain validation of `/workspace/out/` artifacts | Already aligned with Wave 1 scheduler; saves tokens and lowers background noise |
| **Full background VM daemon** | Always-on cloud sandbox per user (Manus/Copilot style) | Violates self-host simplicity and zero-Docker `v1.1` Desktop goal |

### 6. Non-technical `v1.1` Desktop isolation: `MxcWorkspace` vs. local VM (`P1–P11`)

Claude Cowork chose full local VMs (`AVF` / `Hyper-V`) so non-engineers never risk host
credentials, at the cost of ~8 GB RAM and Windows Home incompatibility. Wave 1 chose `MxcWorkspace`
(`microsoft/mxc`: Win 11 24H2+ `ProcessContainer`, macOS `Seatbelt`, Linux `bwrap`) for zero-VM
footprint. Wave 2 must verify `MxcWorkspace`'s exact Windows Home and non-technical UX edge cases.

| Option | Mechanism | Real cost & trade-off |
|---|---|---|
| **Don't build it** | Require Docker Desktop on `v1.1` Desktop | Breaks the locked zero-Docker `v1.1` Desktop goal |
| **Plain code / `MxcWorkspace` (recommended)** | `mxc-sdk` OS-native sandbox with strict `/workspace/` mount, zero host keychain/DB-secret env inheritance, and zero raw shell approval prompts for users | Lightweight (~tens of MB), works on Windows 11 Home, keeps Brain secrets outside `/workspace/` |
| **Full local Linux VM (`AVF` / `Hyper-V`)** | Cowork-style guest rootfs + `VirtioFS` | Excludes Windows Home users and adds ~8 GB RAM overhead |
