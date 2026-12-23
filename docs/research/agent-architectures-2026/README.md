# Production AI Agent Architectures (2026)

This survey documents the end-to-end architectures, failure modes, and design trade-offs of 14
production AI agents across developer tooling, personal knowledge work, generalist computer use,
and regulated enterprise verticals as of December 6, 2026. It is an external reference survey
prepared ahead of Wave 2 of Arno's Architecture Design Review; its findings inform Wave 2 design
drills and do not set product decisions until adopted in [`docs/arno/plan.md`](../../arno/plan.md).

## Reading map

The report is split into six Markdown documents and 15 interactive HTML/SVG architecture diagrams
under [`diagrams/`](diagrams/).

| Document | Scope | Diagrams |
|---|---|---|
| [`developer-agents.md`](developer-agents.md) | Six coding agents: Claude Code, OpenAI Codex, Cursor, GitHub Copilot, JetBrains Junie, and Google Antigravity | 6 diagrams (`claude-code.html` to `google-antigravity.html`) |
| [`personal-and-knowledge-agents.md`](personal-and-knowledge-agents.md) | Three personal and knowledge-work agents: Claude Cowork, Hermes Agent, and OpenClaw | 3 diagrams (`claude-cowork.html`, `hermes-agent.html`, `openclaw.html`) |
| [`generalist-and-domain-agents.md`](generalist-and-domain-agents.md) | Five generalist and regulated vertical agents: Manus, ChatGPT Agent, Perplexity Comet and Computer, Sierra Agent OS, and Harvey AI (plus Cognition Devin notes) | 5 diagrams (`manus.html` to `harvey-ai.html`) |
| [`synthesis-for-arno.md`](synthesis-for-arno.md) | Eight convergent architectural laws, five recurring failure modes, and a six-item Wave 2 discussion agenda for Arno | [`synthesis-isolation-and-control.html`](diagrams/synthesis-isolation-and-control.html) |
| [`sources.md`](sources.md) | Primary-source bibliography of engineering blogs, official docs, repositories, benchmarks, and security disclosures | None |

## Master architectural comparison matrix

The following matrix compares all 14 surveyed agents across execution loop, isolation boundary,
context and memory management, human-in-the-loop control, extensibility, and verification.

| Agent | Domain | Execution loop | Isolation / sandbox | Context & memory | Human-in-the-loop | Extensibility | Verification |
|---|---|---|---|---|---|---|---|
| **Claude Code** | Developer CLI / IDE | Single async turn loop; parallel reads, serial writes | `sandbox-runtime` (`Seatbelt`, `bwrap`, network rules) | 90%+ KV-cache prefix, Tool Search, tiered compaction | Permission modes, lifecycle hooks, subagent limits | MCP servers (`defer_loading`), Skills, hooks | Test & build loops; scoped read subagents |
| **OpenAI Codex** | Developer CLI / IDE / Cloud | Rust `codex-core` over JSON-RPC `app-server` | `Seatbelt`, `bwrap`, Windows sandbox, cloud containers | `AGENTS.md` map, Responses API `/compact` (~90%) | Approval policies in `app-server` protocol | MCP servers, custom tools, `apply_patch` | Automated test/lint loop in git worktrees |
| **Cursor** | AI-native IDE | Composer MoE + async Background Agents | Shadow Workspace + LSP; cloud sandboxes | Merkle tree sync to Turbopuffer; Dynamic Context Files | Reviewable multi-file diffs; async background review | MCP selective schema loading, Agent Skills | Background LSP lints, builds, Speculative Edits |
| **GitHub Copilot** | Sync IDE + Async Cloud | Dual plane: IDE Agent Mode + Actions Coding Agent | Ephemeral GitHub Actions VM + egress firewall | Repo checkout + MCP scoped to target repository | Interactive IDE edits; cloud gated on draft PR | MCP allowlists, custom enterprise MCP servers | Test suite in ephemeral VM + secret push protection |
| **JetBrains Junie** | Deep IDE + CLI | Matterhorn core (`Reason -> Tool -> Observe`) | Git worktrees, IDE VFS, local/CI execution | PSI/AST symbol graph + project guidelines | Upfront plan review + diff acceptance | Tavily web search, IDE refactor APIs | Closed-loop compiler, JUnit/PyTest, `/demo` UI check |
| **Google Antigravity** | Agent-first IDE / Manager | Coordinator + `research` & `browser` subagents | Inherited workspace or isolated git worktree | Artifacts (`implementation_plan`, diffs, proofs) | Agent Manager steering + inline Artifact comments | Skills, MCP servers, custom subagent specs | Browser subagent DOM/console/network verification |
| **Claude Cowork** | Knowledge-work desktop | Claude Code engine inside guest Linux VM | Full local VM (`AVF` / `Hyper-V`), `VirtioFS`, `bwrap` | Mounted folder + Skills + Dispatch schedules | Folder selection only; no raw bash prompts | Hosted MCP connectors, Doc Skills (`docx`/`xlsx`/`pdf`/`pptx`) | In-VM skill scripts; host secrets unreachable |
| **Hermes Agent** | Personal autonomous runtime | Single `AIAgent` core + Gateway + Cron/Webhooks | Pluggable: Local, Docker, SSH, Daytona, Modal, Vercel | `MEMORY.md`, `USER.md`, SQLite `FTS5` session recall | Gateway DM pairing, user allowlists, CLI prompts | Self-authored procedural Skills, MCP, ACP | Self-tested skills; No-Agent deterministic cron |
| **OpenClaw** | Personal channel assistant | Node.js Gateway + Brain + Heartbeat daemon | Host default; Docker/Podman recommended by hardening | `SOUL.md`, `IDENTITY.md`, `MEMORY.md`, `HEARTBEAT.md` | Channel pairing codes, mention gating, exec allowlists | Skills ecosystem (ClawHub) + CLI/browser tools | Weak by default (indirect injection over untrusted reads) |
| **Manus** | Generalist cloud agent | Context-engineered planner + CodeAct loop | Cloud VM container with shell, FS, and browser | Append-only KV-cache prefix, FS spill, `todo.md` recite | Logit-masking state machine; user checkpointing | CodeAct Python scripts, browser, MCP/API tools | Execution feedback inside cloud VM |
| **ChatGPT Agent** | Generalist CUA + Research | Unified Virtual Computer (Operator + Deep Research) | Cloud virtual desktop with shared GUI/text/terminal | Shared VM state across visual, text, and terminal | Watch Mode pauses + human Takeover on auth/MFA/pay | First-party read connectors (Gmail, Drive, GitHub) | Live visual desktop stream + multi-step synthesis |
| **Perplexity Comet & Computer** | AI browser + cloud computer | Comet Sidebar Agent + SPACE microVM orchestrator | Chromium typed DOM + Firecracker microVMs (`SPACE`) | Multi-view page state (HTML, Markdown, AXTree, image) | Mandatory confirmation on financial/destructive actions | Proxy Token Gateway (short-lived connector tokens) | `BrowseSafe` real-time indirect injection classifier |
| **Sierra Agent OS** | Enterprise CX & finance | Modular task orchestrator + model constellation | Enterprise API boundary + policy-restricted agency | Agent Data Platform (persistent customer context) | Real-time Supervisor guardrails + human escalation | Typed enterprise CRM/banking API connectors | `tau-bench` multi-turn simulation + DB ground-truth check |
| **Harvey AI** | Regulated legal platform | Regional auto-orchestrator + Agent SDK Tool Bundles | Multi-region zero-retention cloud workspaces | Vault bulk document rooms + firm playbooks | Attorney review in Web, Word, and Outlook add-ins | Modular legal Tool Bundles + M365 integrations | Citation Source Verifier + `Harvey LAB` rubrics |

## Key takeaways for Arno

Eight architectural patterns recur across the highest-performing systems in this survey, and five
failure modes explain where production agents break. See [`synthesis-for-arno.md`](synthesis-for-arno.md)
for the full synthesis, the [cross-cutting synthesis diagram](diagrams/synthesis-isolation-and-control.html),
and the six-part Wave 2 design agenda mapped to Arno's `P1–P11` problem statements.
