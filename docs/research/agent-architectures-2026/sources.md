# Primary Sources

This bibliography lists the primary engineering posts, official documentation, open-source
repositories, benchmark sites, and security disclosures referenced across this survey as of
December 6, 2026.

## Developer AI agents

- **Claude Code & Anthropic Engineering:**
  - Anthropic, *Claude Code* repository and docs: <https://github.com/anthropics/claude-code>
  - Anthropic, *Introducing advanced tool use on the Claude Developer Platform* (Tool Search Tool and Programmatic Tool Calling): <https://www.anthropic.com/engineering/advanced-tool-use>
  - Anthropic, *Claude Code auto mode* and sandboxing engineering notes: <https://www.anthropic.com/engineering/claude-code-sandboxing>
  - Anthropic, *sandbox-runtime (`srt`)* open-source OS sandbox: <https://github.com/anthropics/sandbox-runtime>
- **OpenAI Codex:**
  - OpenAI, *openai/codex* (`codex-rs`, `codex-core`, `app-server`, `apply_patch`, OS sandboxes): <https://github.com/openai/codex>
  - OpenAI, *Harness engineering: leveraging Codex in an agent-first world* (Ryan Lopopolo, February 11, 2026): <https://openai.com/index/harness-engineering/>
  - OpenAI, *Codex App Server* documentation: <https://developers.openai.com/codex/app-server>
- **Cursor (Anysphere):**
  - Cursor Engineering Blog, *Dynamic Context Discovery*: <https://cursor.com/blog/dynamic-context-discovery>
  - Cursor Engineering Blog, *Shadow Workspace*: <https://cursor.com/blog/shadow-workspace>
  - Cursor Engineering Blog, *Speculative Edits* (Fast Apply): <https://cursor.com/blog/instant-apply>
  - Cursor Engineering Blog, *Composer* and long-horizon RL models: <https://cursor.com/blog/composer>
  - Turbopuffer, *Vector database on object storage* (Cursor indexing case study): <https://turbopuffer.com/>
- **GitHub Copilot:**
  - GitHub Blog, *Copilot coding agent* and *Agent Mode* architecture: <https://github.blog/news-insights/product-news/github-copilot-meet-the-new-coding-agent/>
  - GitHub Docs, *About Copilot coding agent* (ephemeral Actions VM, egress firewall, MCP allowlists): <https://docs.github.com/en/copilot/concepts/about-billing-for-github-copilot-coding-agent>
  - GitHub, *github-mcp-server*: <https://github.com/github/github-mcp-server>
- **JetBrains Junie:**
  - JetBrains, *Junie* product and architecture documentation: <https://www.jetbrains.com/junie/>
  - JetBrains Blog, *Junie coding agent and Matterhorn architecture*: <https://blog.jetbrains.com/ai/>
- **Google Antigravity:**
  - Google Antigravity official site and documentation (Agent Manager, Artifacts, Browser subagent): <https://antigravity.google/>
  - Google Developers Blog, *Introducing Google Antigravity*: <https://developers.googleblog.com/>
- **Cognition (Devin):**
  - Cognition AI, *Don't Build Multi-Agents*: <https://cognition.ai/blog/dont-build-multi-agents>
  - Cognition Docs, *Devin Playbooks & Knowledge*: <https://docs.devin.ai/>

## Personal and knowledge-work AI agents

- **Claude Cowork:**
  - Anthropic / Claude, *Introducing Cowork* and local VM isolation notes: <https://claude.com/blog/cowork-research-preview>
  - Anthropic Support / Docs, *Cowork security and VM architecture (Apple Virtualization Framework & Hyper-V)*: <https://support.anthropic.com/>
- **Hermes Agent:**
  - Nous Research, *hermes-agent* repository (`AIAgent`, Gateway, `MEMORY.md`, SQLite `FTS5`, Skills, Cron): <https://github.com/NousResearch/hermes-agent>
  - Nous Research, *Hermes Agent documentation*: <https://hermes-agent.nousresearch.com/docs/>
- **OpenClaw:**
  - OpenClaw official documentation (Gateway, `SOUL.md`, `MEMORY.md`, Heartbeat, security hardening): <https://docs.openclaw.ai/>
  - Giskard, Cisco, and Imperva security analyses on OpenClaw indirect prompt injection and container isolation.

## Generalist computer-use and regulated vertical agents

- **Manus:**
  - Manus Engineering Blog, *Context Engineering for AI Agents: Lessons from Building Manus*: <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>
- **ChatGPT Agent (Operator + Deep Research):**
  - OpenAI, *Introducing ChatGPT agent* (Unified Virtual Computer, Watch Mode, Takeover): <https://openai.com/index/introducing-chatgpt-agent/>
  - OpenAI, *Operator* system card and safety design: <https://openai.com/index/operator-system-card/>
- **Perplexity Comet and Perplexity Computer:**
  - Perplexity Engineering Blog, *SPACE* Firecracker microVM isolation and Proxy Token Gateway: <https://www.perplexity.ai/hub>
  - Perplexity Secure Intelligence Institute, *BrowseSafe* and *BrowseSafe++* indirect prompt-injection benchmarks: <https://github.com/perplexityai/browsesafe>
  - Trail of Bits, *CometJacking* / AI browser indirect prompt-injection disclosure: <https://blog.trailofbits.com/>
- **Sierra Agent OS:**
  - Sierra Blog, *Agent OS*, Supervisors, and *Agent Data Platform*: <https://sierra.ai/blog>
  - Sierra / Princeton, *tau-bench* benchmark repository and documentation: <https://github.com/sierra-research/tau-bench>
- **Harvey AI:**
  - Harvey Blog, *Multi-model orchestration, Vault, Citation verification, and Harvey LAB*: <https://www.harvey.ai/blog>
  - Harvey LAB legal agent benchmark: <https://github.com/harveyai>
