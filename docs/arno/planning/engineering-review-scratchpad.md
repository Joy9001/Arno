# Architecture design review scratchpad (temporary)

> [!WARNING]
> **Temporary engineering scratchpad.** This file captures engineering architecture, mechanisms,
> verified 2026 technical caveats, prior-art harness references, and draft Definition of Done
> (`DoD`) gates separated from [`product-spec.md`](product-spec.md). Delete this file after the
> Architecture Design Review records final architecture decisions in [`plan.md`](../plan.md) and
> `docs/arno/specs/` and finalizes release ship gates in
> [`completion-checklist.md`](../completion-checklist.md).

This scratchpad organizes every engineering topic for the Architecture Design Review session so
[`product-spec.md`](product-spec.md) stays purely product-focused.

---

## 1. Platform layer separation, deployment, database, encryption, and sandbox

- **Layer separation:** One unified backend API (currently FastAPI in v0.5.0) serves **Web (v1.0)
  -> Desktop App (v1.1) -> Mobile App (v1.2)** gradually; daily mobile use before v1.2 runs through
  the Arno Web _Progressive Web App_ (`PWA`).
- **Core tension:** Target-user distribution vs. Docker Desktop friction. Mainstream desktop users
  do not expect to install Docker Desktop to run a desktop app, whereas v0.5.0 currently relies on
  PostgreSQL 18, Docker Compose, `pg_dump | restic` encrypted backups, and a Docker Python sandbox.
- **Decisions needed:**
  - Acceptable onboarding and distribution friction per release (`v1.0` Web, `v1.1` Desktop, `v1.2`
    Mobile).
  - Storage engine & ledger architecture: PostgreSQL 18 vs. embedded SQLite + SQLCipher
    (OS-keychain AES-256 encryption + atomic `VACUUM INTO` -> `restic`). Settle before v1.0
    feature work to avoid a costly rewrite between v1.0 and v1.1.
  - Integer minor-unit double-entry ledger (`movements` / `movement_legs`, `undo_log`, `agent_ro`
    read-only enforcement).
  - **Premature-interface check (`AGENTS.md` rule):** Explicitly decide whether to build a
    `LocalePack` plugin interface while only `src/arno/india/` exists, or keep plain India-isolated
    modules (`src/arno/india/`) until a second country pack is requested.
  - Sandbox runtime: Docker `sandbox` container (full CPython + NumPy/PDF/Excel libs) vs.
    `pydantic-monty` (Rust Python VM, sub-ms startup, controlled Python subset without C-extensions)
    or Pyodide/WASM.

## 2. Cross-platform UI sharing

- **Requirement:** Web (`v1.0`), Desktop (`v1.1`), and Mobile (`v1.2`) must share one visual theme
  and core pages/components without per-platform rewrites, backed by one unified API.
- **Options to evaluate:** Tauri (Desktop) + Capacitor (Mobile) over the existing React/Vite/Tailwind
  PWA vs. React Native / Electron alternatives.

## 3. LLM authentication, MCP, and Google Workspace OAuth lifecycle

- **Sanctioned LLM auth paths:**
  1. `Sign in with ChatGPT` OAuth (`PKCE`, dynamic client registration via `ext_agent_host_id`,
     `chatgpt.tokens.use.direct`): targets the Responses API (`store: false`, `stream: true`);
     hitting rolling 5-hour or weekly percentage caps returns `429 subscription_sharing_usage_limit_exceeded`
     with no API fallback (expected user behavior).
  2. `BYOK` API keys + local models (Ollama / `llama.cpp`).
  3. **Optional local Arno `MCP` server (Claude Desktop companion mode only):** Exposes Arno's
     capabilities to **Claude Desktop** locally. Note: `claude.ai` web connectors dispatch from
     Anthropic's cloud servers and reject `localhost` / private Tailscale IPs (requiring a public
     HTTPS URL). Also note the product tradeoff: when connected via MCP, Claude Desktop acts as the
     agent, bypassing Arno's verdict cards, inline undo UI, masking, and spend caps.
- **Universal MCP Client + `BYO-MCP`:** Opt-in built-in connectors plus user-attached `MCP`
  servers.
- **Google Workspace (`BYOC`) tooling & OAuth caveat:**
  - `@googleworkspace/cli` (`gws`, Apache-2.0) + `gcloud` automated `BYOC` + Google Workspace
    `MCP` endpoints (`--tools`, per-service `--permissions` levels such as Gmail `readonly | organize |
    drafts | send | full`, and subtractive `--disabled-tools`), avoiding the annual `$500–$4,500+`
    `CASA` Tier-2 audit.
  - **Personal `@gmail.com` caveat:** GCP `Testing` mode expires refresh tokens every **7 days**
    (`invalid_grant`). `Internal` mode requires paid Google Workspace. Switching a personal `BYOC`
    project to `In production` removes the 7-day expiry under the 100-user cap, **but** unverified
    apps requesting restricted `gmail.*` scopes still show an "Unverified app" warning screen on
    consent. Weigh `In production` unverified `BYOC` click-through vs. Gmail IMAP App Password
    (2-minute setup, no 7-day expiry; note an App Password grants **full mailbox IMAP access**
    including move/delete, so read-only behavior is enforced solely by Arno's client code) + OAuth
    for Calendar/Drafts.

## 4. Multi-currency and FX handling (Option A locked for v1.0)

- **Product decision locked:** Option A — **one configurable home currency per instance** (`INR`
  first), with foreign purchases recorded at the charged home-currency amount in `v1.0`
  (multi-currency accounts stay parked in [`parked.md`](parked.md)).
- **Engineering note:** Keep schema/currency formatting parameterized by instance `base_currency`
  (integer minor units) rather than hardcoding `INR`/paise or midnight-IST resets outside
  `src/arno/india/`.

## 5. Reversible PII vault mechanics

- **Three-ring policy & tool-call rehydration:**
  - Ring 1 always-scrub (`< 1 ms` deterministic): passwords, `OTPs`, `CVVs`, API tokens, full
    account/card numbers (preserving last 4 digits), `PAN`, Aadhaar, `SSN`, `IBAN`.
  - Ring 2 reversible pseudonymization (`[EMAIL_1]`, `[PERSON_1]`, `[PHONE_1]`) with local
    tool-call and reply rehydration.
  - Ring 3 never-scrub (amounts, dates, currencies, public merchants/institutions, rates, tax
    sections, cities).
- **v1.0 baseline vs. NER:**
  - **Ring 1 regex + DB-seeded exact dictionary scrubbing:** Pseudonymizes values Arno already
    stores (owner name, email, phone, account/card numbers, `people` contacts) in `< 1 ms` with
    zero model download and zero Indian-merchant collisions (`Tata`, `Kotak`, `Swiggy`, `Bajaj`).
  - **Local NER (`GLiNER2-PII`, `mDeBERTa-v3-base`, Apache-2.0):** ~180 ms CPU p50 per chunk.
    ONNX maintainers warn against `INT8` quantization on DeBERTa-v3 (severe attention outlier
    saturation drops PII recall); use **FP16** (~600 MB–1.2 GB) if adopted.
- **Rehydration risks:** Escaping/quoting inside `run_query` SQL or `run_python`, case/substring
  mismatches, and preventing literal `[PERSON_1]` leaks into Gmail drafts.

## 6. Self-improvement, Agent Skills (`SKILL.md`), and prior-art harness reference

Study proven open-source agent and harness implementations in the Architecture Design Review rather
than reinventing patterns from scratch:

- **Agent Skills (`SKILL.md`) specification:**
  [Anthropic Agent Skills Overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)
  — progressive disclosure (`name` + `description` loaded at startup; full `SKILL.md` instructions,
  `scripts/`, and `references/` loaded on demand), plus lightweight version history and rollback.
- **`NousResearch/hermes-agent` reference notes:**
  - Split memory model: **declarative persistent memory** (durable user facts/preferences) vs.
    **procedural skills** (`SKILL.md` workflows loaded only when relevant).
  - Consent-aware self-improvement loop: automatic capture of small preferences/corrections
    (visible and undoable) paired with background review / `/learn` + `write_approval` gating for
    new or modified workflows and rules so behavior never silently drifts.
  - Session storage & lineage (`SQLite` + `FTS5` full-text search), pluggable runtime/provider
    resolution, and mature open-source repository/docs structure.
  - Supply-chain safety: never auto-install untrusted community skills onto a financial agent with
    shell/ledger access (prior public registry audits flagged hundreds of malicious skills).
- **Claude Code & OpenAI Codex harness patterns:** Study tool-permission matrices, context
  compaction, sub-agent/background delegation, and sandboxed script execution ergonomics.
- **Rule 4 & safety:** Store canonical Playbooks (`SKILL.md` + `scripts/`) and `playbook_versions`
  in the database; execute all Playbook `scripts/` inside the isolated sandbox; gate script-bearing
  Playbook creation/edits at Tier 2; and test indirect prompt injection from untrusted Gmail and
  Calendar payloads.

## 7. System One models and traditional ML/DL

- **Principle:** Keep System One models and classical ML/DL as problem-driven engineering tools—not
  hard upfront stack requirements—for concrete bottlenecks (such as transaction categorization,
  email triage, or safety guardrails).
- **Verified tradeoffs:** Cloudflare `Clef` (27B) and `Clef-flash` (9B, Apache-2.0) are heavy to
  host locally (~5–6 GB RAM quantized) and calling Workers AI or TypeSafe AI (`Jev`, API-only) adds
  a second cloud provider receiving financial text. Evaluate smaller System One models or classical
  ML only when deterministic code + frontier structured outputs fall short.

## 8. Generative UI, artifact export pipeline, and Level-3 `ActionProvider`

- **Generative UI spec choice:** `json-render` (React/Tailwind/Zod strict component catalog, zero
  XSS) vs. `A2UI` (cross-platform declarative protocol) vs. `MCP Apps` (iframe HTML/JS—conflicts
  with strict CSP).
- **Rule 1 enforcement:** Interactive Generative UI widgets (sliders, regime toggles) must recompute
  strictly through backend calculation endpoints—zero duplicated client-side JS financial math.
- **Artifact export pipeline:** Sandbox/host tooling for generating and validating `.pdf`, `.xlsx`
  (asserting live formulas evaluate without `#REF!`/`#VALUE!`), `.docx`, `.pptx`, `.png`, `.svg`,
  and `.csv`.
- **Premature-interface check (`ActionProvider` vs. `AGENTS.md`):** Decide in the Architecture
  Design Review whether an `ActionProvider` interface built ahead of `P11` Level-3 payments is
  justified now or violates `AGENTS.md`'s rule against abstractions with one caller.

## 9. External finance feed caveats

- `AMFI`: Stable zero-key daily Indian mutual fund `NAV` feed.
- `yfinance` / Yahoo Finance: Unofficial scraped endpoints with crumb/cookie breakage and ToS
  restrictions.
- `Zerodha Kite MCP`: Official and free, but requires daily login/TOTP (no silent background sync).
- `SEC EDGAR`: Zero-key, requires custom `User-Agent: AppName contact@email.com` header.
- `FRED`: Official API requires a free registered `FRED_API_KEY` (only undocumented CSV works
  keyless).
- `RBI`: Split across DBIE portals, FBIL forex pages, and authenticated RBIH APIs (no single
  zero-key feed).
- `Razorpay MCP`: Merchant gateway tool (orders, settlements, invoices for freelancers/merchants),
  not a personal consumer payment rail.

## 10. Observability, testing, evals, and benchmarks

- Trace storage and debugging UI (Phoenix / Logfire / OpenTelemetry), `pass^3` eval runner,
  regression benchmark tracking, and latency measurement semantics (`TTFT <= 2 s` across
  multi-tool turns).

## 10a. Domain specification notes moved out of `PRODUCT.md`

Permanent destination before deleting this scratchpad:

- **India Income-tax Act, 2025 (`P9`) -> future `docs/arno/specs/tax.md`:** Thresholds update per
  Budget: ₹4 lakh basic exemption / filing threshold vs. ₹12 lakh Section 156 rebate (₹12.75 lakh
  effective for salaried earners after the ₹75,000 standard deduction); special-rate `STCG`/`LTCG`
  excluded from Section 156 rebate; Old vs. New regime break-even; Corporate `NPS` under Section
  124(1)/(2) (14% private-sector cap under default regime, ₹7.5 lakh combined
  EPF/NPS/superannuation cap); `FBP` and `EPFO` readiness.
- **Browser portal authentication (`P7`) -> future browser-automation spec:** User signs into
  bank/utility portals inside their own browser session; Arno never collects, sees, or stores
  portal passwords.
- **Artifact formats -> output/artifact spec:** `.pdf`, `.xlsx` (live formulas), `.docx`, `.pptx`,
  `.png`, `.svg`, and `.csv`.

---

## 11. Draft Definition of Done gates (to finalize post-review)

These draft gates are calibrated against the locked architecture and moved into
[`completion-checklist.md`](../completion-checklist.md) after the Architecture Design Review.

### Three-layer validation

1. **Owner's real daily life:** Real Gmail, Google Calendar, real bank accounts, and tight-runway
   cashflow scenarios to prove real authentication, connectors, and daily feel.
2. **Three Full-Life Synthetic Personas (India-focused for `v1.0`):** Complete, realistic fixtures
   (statements, synthetic Gmail threads, Calendar events, loans, and goals) aligned with
   [`product-spec.md`](product-spec.md)'s two segments:
   - Salaried urban earner with EMIs, credit cards, trips, and "No-Cost EMI" traps.
   - Salaried earner managing a thin month-end buffer and recurring obligations.
   - Freelancer with irregular income, advance-tax exposure, and overlapping renewals.
3. **External alpha testers:** At least 3 external users with diverse real finances installing from
   documentation alone.

### Draft Horizon A — Wave 1 (`v1.0`) ship contract (quality-gated, no fixed calendar)

1. **Onboarding:** A new user on Windows, macOS, or Linux goes from install to connected LLM
   (`Sign in with ChatGPT` or `BYOK`), Google Workspace (`BYOC` with per-app controls), and at
   least one financial source, receiving a first verified life-aware answer within an onboarding
   time target **calibrated against the chosen Google auth path** in the Architecture Design Review.
2. **Problem-statement correctness (`P1–P5`):** Automated end-to-end evals across all 3 Full-Life
   Synthetic Personas—with minimum coverage per problem statement (`P1–P5`), `pass^3` stability,
   and negative/refusal evals (prompt injection, product neutrality, unknown-data honesty)—achieve
   **at least a 90% task pass rate**, **0 untraced or hallucinated financial figures**, and
   **within ₹1 or 0.01% math accuracy** on `P4` fine-print calculators.
3. **Generative UI and artifacts:** Renders spec-driven interactive in-chat widgets (whose
   recalculations execute strictly through backend calculation endpoints) and generates valid,
   verified downloadable files across all seven supported formats (`.pdf`, `.xlsx`, `.docx`,
   `.pptx`, `.png`, `.svg`, `.csv`), asserting live `.xlsx` formulas evaluate without errors.
4. **Trust, PII, and Playbooks:** When the PII toggle is ON, Ring-1 secrets/account IDs never
   appear in outbound LLM payloads, Ring-2 personal identifier masking avoids false-positive
   corruption of merchants/institutions, and tool-argument rehydration passes end-to-end; the LLM
   has zero access to the audit log and PII store; all 4 Permission Matrix tiers, per-app Google
   Workspace allow/deny controls, and indirect prompt-injection defenses pass automated tests; at
   least 3 versioned `SKILL.md` Playbooks are created, rolled back, and reliably executed with any
   scripts running inside the isolated sandbox.
5. **Usability, spend control, and observability:** Median conversational response **8 seconds or
   less** (`TTFT` **2 seconds or less**); user-configured daily and monthly spend caps enforce
   limits accurately (`$0` tracked for ChatGPT OAuth and local models); live traces and eval
   results are inspectable in the observability stack.
6. **Durability and upgrades:** Encrypted backup and verified restore drill pass, with a clean
   upgrade path from `v0.5.0`.
7. **Live human proof:** **14 consecutive days** of daily real-life use by the owner plus **at
   least 3 external alpha users** installing from docs alone and running Arno on their own lives
   with zero blocker bugs.

### Draft Horizon B — Mature open-source product

1. **Complete life-finance coverage:** Problem waves `P1–P11` and Web, Desktop, and Mobile
   surfaces shipped cleanly on one unified core (quality-gated).
2. **Organic community pull (zero telemetry — observable metrics only):** **1,000+ GitHub stars**,
   active GitHub issues/discussions, **5+ merged external community PRs** (connectors, country
   packs, or `SKILL.md` playbooks), and voluntary user feedback.
3. **Sustained daily reliance:** Confirmed through external alpha/community feedback and zero
   unresolved daily-use blockers.
