# Personal and Knowledge-Work AI Agents

This document examines three non-developer and personal autonomous agents—Claude Cowork, Nous
Research's Hermes Agent, and OpenClaw—focusing on how each handles local OS isolation, persistent
memory, procedural skills, proactive scheduling, and indirect prompt injection. Citations resolve in
[`sources.md`](sources.md).

---

## 1. Claude Cowork (Anthropic)

### End-to-end architecture

[View architecture diagram: Claude Cowork](diagrams/claude-cowork.html)

Claude Cowork brings the Claude Code execution engine to non-technical knowledge workers (finance
analysts, operations leads, founders) inside Claude Desktop and Dispatch/Scheduled Tasks. Because
knowledge workers should never be asked to judge raw `bash` commands, Anthropic moved the entire
agent runtime inside a **full local Linux virtual machine (VM)**:

- **OS-native hypervisors:** On macOS, Claude Desktop boots a lightweight Linux rootfs via **Apple's
  Virtualization Framework (`VZVirtualMachine`)**; on Windows (Pro/Enterprise/Education), it uses
  **Host Compute System (HCS) / Hyper-V**.
- **Explicit VirtioFS boundary:** The host user selects specific workspace folders mounted into the
  guest VM over `VirtioFS`. The rest of the host filesystem, macOS Keychain, Windows Credential
  Manager, and SSH keys remain structurally invisible to the guest kernel.
- **Defense-in-depth inside the guest:** Inside the VM, the Claude Code engine runs as an
  unprivileged Linux user layered with `bubblewrap` namespaces, `seccomp` syscall filters, Apache-2.0
  document skills (`docx`, `xlsx`, `pdf`, `pptx`), and hosted MCP connectors.

### Core problems faced

1. **Non-technical users cannot safely approve shell commands:** Asking a knowledge worker whether
   a complex Python or `bash` one-liner is safe leads directly to blind approvals and host
   compromise.
2. **High-value host credential exposure:** Running an agent directly on the host desktop exposes
   browser cookies, SSH keys, and OS keychains to prompt injection inside downloaded PDFs or emails.

### How the architecture solved them

- **Structural VM invisibility:** By putting a real hypervisor boundary between the agent's Linux
  kernel and the host OS, even a total agent misalignment or RCE inside the guest cannot read host
  keychains or unmounted directories.
- **Packaged Document Skills:** Curated `docx`, `xlsx`, `pdf`, and `pptx` skills guide the agent's
  file creation and verification workflow inside the VM without user scripting.

### Why it succeeded and trade-offs

Cowork proved that **security boundaries must match the user's technical literacy**: non-engineers
need structural containment, not finer-grained terminal prompts. The trade-off is heavy local
resource overhead (~8 GB RAM VM allocation on macOS) and Windows Home incompatibility because HCS /
Hyper-V requires Windows Pro or higher.

---

## 2. Hermes Agent (Nous Research)

### End-to-end architecture

[View architecture diagram: Hermes Agent](diagrams/hermes-agent.html)

Hermes Agent is an open-source, model-agnostic autonomous agent runtime designed as a long-running
personal assistant that learns across sessions. It separates a single `AIAgent` core from entry
surfaces, persistence, and execution backends:

- **Decoupled surfaces and Gateway:** One `AIAgent` loop serves an interactive CLI, IDE extensions
  over ACP/JSON-RPC, a **25+ platform messaging Gateway** (Telegram, Discord, Slack, WhatsApp,
  Teams, email) with DM pairing and user allowlists, and a built-in scheduler.
- **Tiered memory (`MEMORY.md` + `FTS5`):** Curated Markdown files (`MEMORY.md`, `USER.md`) hold
  durable facts and dialectic user preferences, while SQLite `FTS5` indexes past transcripts for
  cross-session recall paired with micro-compaction.
- **Procedural Skills learning loop:** Beyond declarative facts, Hermes authors, tests, and patches
  reusable **Skills** (runbooks and tool chains) from completed tasks and loads them on demand.
- **Pluggable sandboxes & dual-mode Cron:** Execution routes to Local, Docker, SSH, or hibernating
  cloud sandboxes (Daytona, Modal, Vercel). Scheduled and webhook-triggered jobs support both **Agent
  mode** (full LLM session) and **No-Agent mode** (zero-LLM static script execution).

### Core problems faced

1. **Session amnesia and repeating mistakes:** Standard chat agents restart from zero every thread,
   forgetting user conventions and previously solved tool workflows.
2. **Scheduled automation cost:** Waking a frontier LLM for every routine polling job burns tokens
   needlessly.
3. **Provider and runtime lock-in:** Coupling the loop to one model vendor or local-only shell breaks
   portability between laptops and always-on servers.

### How the architecture solved them

- **Declarative + procedural split:** `MEMORY.md` + `FTS5` capture *what is true*, while the Skills
  store captures *how to do tasks*, keeping the active system prompt cache-stable.
- **Agent vs. No-Agent cron modes:** Deterministic checks run at \$0 LLM cost in No-Agent mode and
  escalate to Agent mode only when reasoning or exception handling is required.
- **Registry-based provider and sandbox backends:** Swapping between OpenRouter, local models,
  Docker, or hibernating cloud sandboxes requires configuration rather than core rewrites.

### Why it succeeded and trade-offs

Hermes succeeded in the open-source ecosystem because it unified chat channels, memory, self-authored
skills, and cron into one coherent self-hostable daemon. The trade-off is that self-authored skills
and autonomous memory writes require strong sandbox isolation and verification—if an untrusted
input corrupts a skill or `MEMORY.md`, future turns inherit the poisoned behavior.

---

## 3. OpenClaw

### End-to-end architecture

[View architecture diagram: OpenClaw](diagrams/openclaw.html)

OpenClaw is an open-source personal AI agent gateway famous for connecting everyday messaging apps
(WhatsApp, Telegram, Signal, iMessage/BlueBubbles, Discord, Slack) directly to local host execution
and persistent workspace files:

- **Hub-and-spoke Gateway:** A Node.js Gateway manages channel ingestion, DM pairing codes, mention
  gating, authentication tokens, and request queues when the agent is busy.
- **Workspace identity injection:** Before every turn, the runtime injects local Markdown files—
  `SOUL.md` (persona and boundaries), `IDENTITY.md` (owner profile), `MEMORY.md` (long-term facts),
  and `HEARTBEAT.md` (proactive background ticks)—into the system context.
- **Proactive Heartbeats and Crons:** Periodic system ticks and webhooks wake the agent to triage
  messages or run background maintenance without a human prompt.

### Core problems faced

1. **Indirect prompt injection across host boundaries:** Because OpenClaw reads untrusted external
   content (webpages, emails, shared chats, PDFs) in the same loop that holds host shell, browser,
   and credential access, security audits by Giskard, Cisco, and Imperva demonstrated cross-boundary
   remote code execution and data exfiltration.
2. **Memory poisoning:** An injected instruction in an external email or webpage can instruct the
   agent to write persistent malicious rules into `MEMORY.md` or `SOUL.md`, surviving across future
   turns.
3. **Insecure default deployments:** Running the Node.js Gateway directly on a bare-metal host
   without container isolation turns any model misrouting into full user-account compromise.

### How the architecture solved them

- **Defense-in-depth hardening guidelines:** OpenClaw's security posture relies on strict DM pairing
  and channel allowlists, mention-gating in group chats, frontier model selection (lower injection
  susceptibility), hard command-line allowlists, and running the Gateway inside isolated Docker or
  Podman containers rather than bare metal.

### Why it succeeded and trade-offs

OpenClaw proved massive user demand for **ambient, messaging-native personal agents** whose identity
and memory live in transparent local Markdown files. At the same time, its real-world security
disclosures taught the industry a foundational lesson: **an agent that combines untrusted external
inputs, persistent writable memory, and unsandboxed host tools cannot rely on prompt rules alone**—
the boundary must be enforced in OS isolation, provenance separation, and deterministic approval
gates.
