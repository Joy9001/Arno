# Generalist Computer-Use and Regulated Vertical Agents

This document examines five production generalist and high-stakes domain agents—Manus, ChatGPT
Agent (Operator and Deep Research), Perplexity Comet and Computer, Sierra Agent OS, and Harvey AI—
alongside Cognition's architectural findings on Devin. Citations resolve in [`sources.md`](sources.md).

---

## 1. Manus (Generalist Cloud Agent)

### End-to-end architecture

[View architecture diagram: Manus](diagrams/manus.html)

Manus popularized **context engineering** as a first-class systems discipline. Rather than training
custom end-to-end models, Manus surrounds frontier LLMs with a cloud VM sandbox (shell, filesystem,
headless browser) and engineers every byte of the context window around KV-cache hit rates and
action determinism:

- **Append-only KV-cache prefix:** Production agent turns average roughly a 100:1 input-to-output
  token ratio. Manus keeps system prompts and tool definitions strictly static and append-only—
  banning dynamic timestamps or mid-loop tool-list mutations—so cached prefix tokens cost ~10x less
  and load dramatically faster.
- **Logit-masking state machine:** Instead of adding or removing tool schemas mid-loop (which
  busts the KV cache and confuses the model), Manus uses a context-aware state machine during
  decoding to mask disallowed tool token logits.
- **CodeAct + filesystem external memory:** Inside the cloud VM, the agent writes Python and shell
  (`CodeAct`) to crunch bulky payloads and spills large intermediate artifacts to disk, keeping raw
  clutter out of the context window.
- **Attention recitation (`todo.md`):** Early iterations forced the agent to rewrite and recite a
  `todo.md` checklist near the end of context to counter "lost-in-the-middle" goal drift, later
  evolving into structured planner objects.

### Core problems faced

1. **KV-cache invalidation:** Mutating tool schemas or dynamic header metadata on each turn forces
   full prompt re-prefill, multiplying latency and API spend.
2. **Context rot in long trajectories:** Dozens of web scrapes and JSON tool outputs overwhelm
   attention and cause the agent to forget its original constraints.

### How the architecture solved them

- **Static schemas + logit masking:** Decoupling *what tools exist in the prompt* from *which
  tools can be sampled right now* preserves 100% prefix cacheability.
- **Filesystem as lossless external memory:** Storing intermediate data on the VM disk lets the
  agent inspect slices deterministically via `CodeAct` rather than keeping everything in RAM-like
  prompt tokens.

### Why it succeeded and trade-offs

Manus proved that disciplined context engineering outperforms brittle prompt tricks on long-horizon
generalist tasks. Its trade-off is that logit masking requires inference-API or token-level control
not exposed by every hosted model provider (where deferred tool search or static toolsets with
runtime policy checks must substitute), and cloud VMs add per-session compute cost.

---

## 2. ChatGPT Agent (Operator + Deep Research)

### End-to-end architecture

[View architecture diagram: ChatGPT Agent](diagrams/chatgpt-agent.html)

OpenAI merged its standalone **Operator** computer-using agent (CUA) and **Deep Research** into a
unified **ChatGPT Agent** running inside a cloud **Unified Virtual Computer**:

- **Shared multi-modal workspace:** One virtual desktop hosts a visual GUI browser (vision + mouse
  + keyboard actions), a fast text browser, a code terminal, document/spreadsheet generators, and
  authenticated read connectors (Gmail, Drive, GitHub). The agent switches between visual clicking
  and terminal scripting without losing shared file or session state.
- **Watch Mode & Takeover:** The user watches a live desktop stream. On sensitive domains (banking,
  email, checkout, credential forms), **Watch Mode** pauses execution if the user navigates away or
  goes inactive, and **Takeover** hands direct mouse/keyboard control to the human for MFA,
  CAPTCHAs, and payments.

### Core problems faced

1. **GUI-only vs. API-only trade-off:** Visual browser agents are slow for bulk text synthesis,
   while text-only agents fail on interactive web portals with no API.
2. **Irreversible real-world actions:** Letting an autonomous browser agent submit payments, enter
   credentials, or send emails unattended creates unacceptable financial and security liability.

### How the architecture solved them

- **Unified Virtual Computer:** Combining CUA visual browsing, text browsing, and a terminal in one
  stateful VM lets the agent use the fastest modality for each step.
- **Watch Mode & Takeover checkpoints:** Sensitive portals enforce active human presence and hand
  direct UI control back to the user for authentication and final confirmation.

### Why it succeeded and trade-offs

ChatGPT Agent set the consumer UX standard for safe browser automation: **live visibility plus
seamless human takeover**. Its trade-off is high per-task latency on visual CUA loops and the
operational cost of streaming cloud virtual desktops for every session.

---

## 3. Perplexity Comet and Perplexity Computer

### End-to-end architecture

[View architecture diagram: Perplexity Comet and Computer](diagrams/perplexity-comet-computer.html)

Perplexity splits agentic browsing and heavy autonomous execution across two complementary layers:

- **Comet AI Browser:** A Chromium-based browser with a sidebar agent that maps interactive web
  elements into typed objects (callable buttons and assignable form fields) across tabs.
- **Perplexity Computer (`SPACE`):** An execution framework running heavy multi-step coding, file,
  and web tasks inside ephemeral **Firecracker microVMs**—each with a dedicated Linux kernel,
  resettable root filesystem, restrictive network namespace, and a **Proxy Token Gateway** that
  injects short-lived tokens so raw user credentials never enter the VM.

### Core problems faced

1. **Indirect prompt injection ("CometJacking"):** Security researchers (Trail of Bits, LayerX,
   Brave) showed that malicious DOM text or crafted URL parameters can hijack a browser-sidebar
   agent that shares context with authenticated connectors (such as Gmail or Calendar), encoding and
   exfiltrating private data.
2. **Raw secret exposure inside execution sandboxes:** Storing OAuth tokens or API keys inside a
   container running untrusted web/code payloads allows exfiltration on compromise.

### How the architecture solved them

- **`BrowseSafe` / `BrowseSafe++` multi-view classifier:** Perplexity built and benchmarked a
  lightweight real-time classifier that scans HTML, Markdown, accessibility trees, and screenshots
  together to detect and block indirect prompt injections before content enters the agent loop.
- **`SPACE` Firecracker microVMs + Proxy Token Gateway:** Hardware-virtualized microVMs isolate
  compute, while the external Proxy Token Gateway keeps long-lived credentials outside the VM.

### Why it succeeded and trade-offs

Perplexity's architecture directly addresses the hardest problem in web-connected personal agents:
**separating untrusted web DOMs from authenticated user connectors**. The trade-off is added
latency from multi-view `BrowseSafe` classification and microVM lifecycle management, plus the
reality that semantic prompt-injection classifiers reduce—but never mathematically eliminate—novel
injection risk, requiring human confirmation gates on state-changing actions.

---

## 4. Sierra Agent OS (Enterprise Finance and CX)

### End-to-end architecture

[View architecture diagram: Sierra Agent OS](diagrams/sierra-agent-os.html)

Sierra builds brand-facing conversational and autonomous agents for high-stakes enterprise domains
including banking, financial services, and retail. Its **Agent OS** treats non-determinism as the
primary enemy:

- **Modular task decomposition & constellation of models:** Instead of one monolithic prompt, Agent
  OS splits behavior into discrete tasks (retrieval, classification, policy checking, tone, tool
  calls) routed across specialized fast and deep-reasoning models.
- **Agent Data Platform (ADP) & Supervisor guardrails:** Persistent customer context feeds into
  real-time **Supervisors** that enforce strict business rules, constrain autonomy on regulated
  topics, and escalate edge cases to human agents.
- **Deterministic evaluation (`tau-bench`):** Co-developed by Sierra researchers, `tau-bench`
  evaluates multi-turn agents against simulated users and enterprise policies by grading the
  **final database state and policy adherence**, not subjective LLM-as-a-judge scores.

### Core problems faced

1. **The 1-in-10,000 hallucination failure:** In enterprise finance, even rare policy violations or
   invented figures become daily operational failures at scale.
2. **Misleading single-turn evals:** Static benchmarks miss multi-turn policy drift when users push
   back or request exceptions.

### How the architecture solved them

- **Policy-bounded agency + real-time Supervisors:** Sensitive state mutations are mediated by
  deterministic policy checks rather than raw LLM discretion.
- **Simulation + ground-truth DB assertions (`tau-bench`):** Pre-deployment testing simulates full
  multi-turn conversations and verifies exact database post-conditions.

### Why it succeeded and trade-offs

Sierra succeeded in regulated enterprise finance because it refused to ship unverified LLM output
as truth, pairing a multi-model runtime with deterministic DB-state evaluation. The trade-off is
higher upfront authoring effort to encode explicit policies, Supervisors, and simulated user
environments for every workflow.

---

## 5. Harvey AI (Regulated Legal Platform)

### End-to-end architecture

[View architecture diagram: Harvey AI](diagrams/harvey-ai.html)

Harvey AI serves law firms and corporate legal teams inside web workspaces and native Microsoft
Word and Outlook add-ins:

- **Regional auto-orchestration:** Routes tasks across zero-retention multi-model cloud deployments
  (Anthropic Claude, OpenAI, Google, Mistral, and custom fine-tunes) based on task complexity and
  regional data-residency rules.
- **Agent SDK Tool Bundles + Vault:** Modular tool bundles execute long-horizon document workflows
  (classification, extraction, playbook comparison, redlining) over **Vault** workspaces holding
  thousands of contracts.
- **Citation Source Verifier & `Harvey LAB`:** Custom metadata parsing and fuzzy-matching pipelines
  verify every extracted clause and citation against primary statutes, case law, and firm
  precedents, backed by three-pillar evaluation (`Harvey LAB` rubrics, automated regression suites,
  and lawyer reviews).

### Core problems faced

1. **Zero tolerance for fabricated citations or ungrounded clauses:** A single hallucinated legal
   reference destroys attorney trust and triggers professional liability.
2. **Bulk data rooms exceeding single context windows:** M&A due diligence spans thousands of
   contracts that cannot fit naively in one prompt.

### How the architecture solved them

- **Traceable source linking:** Every extraction carries an explicit side-by-side link to its exact
  underlying paragraph or playbook rule, verified by an automated Knowledge Source Identification
  system.
- **SDK Tool Bundles over Vault:** Separating bulk document search/extraction tools from the core
  reasoning loop keeps context clean and auditable.

### Why it succeeded and trade-offs

Harvey succeeded by making **verifiable provenance** (every claim linked to its primary document)
and **data residency/zero retention** non-negotiable architectural invariants. The trade-off is
heavy multi-cloud compliance engineering and domain-specific verification infrastructure.

---

## 6. Cross-Agent Note: Cognition Devin ("Don't Build Multi-Agents")

Cognition's architecture for **Devin** (isolated cloud VMs with shell, editor, browser, upfront
interactive confidence-scored planning, and reusable Playbooks/Skills) reinforced a critical rule
for coding and execution agents: **avoid uncoordinated parallel-writer multi-agent swarms**. When
multiple subagents write to shared state concurrently without full cross-visibility, they make
conflicting architectural assumptions that compound errors. Reliable systems keep **writes
single-threaded** under one primary owner and reserve subagents strictly for read-only exploration,
isolated verification, or clearly partitioned tasks.
