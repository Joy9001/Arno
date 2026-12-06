# Completion checklist

This document tracks every release-specific Definition of Done gate between Arno's built codebase
and "shipped" as defined in [`plan.md`](plan.md#what-shipped-means). Work through the phases in
order: carry-forward real-data checks and Wave 1 (`v1.0`) gates close before `v1.1` Desktop and
`v1.2` Mobile gates.

---

## 1. Carry-forward real-data and device prerequisites

These items require real statements, real endpoints, a phone, or a second machine and cannot be
closed in CI alone:

- [ ] **Collect and test Union Bank statements.** Add 12 months of real Union Bank statements under
      `private/statements/union/`, import them through the review screen, and record the format and
      extraction result in [`specs/import.md`](specs/import.md#bank-format-findings).
- [ ] **Complete the 12-month real backfill.** Reconcile remaining Slice cycles and commit the
      backfill through the review screen so baselines reflect every active account.
- [ ] **Verify the 48-hour stale-backup alert.** Pause backups intentionally, wait past 48 hours
      (`backup_check`), confirm one deduplicated `backup_stale` inbox alert appears, and confirm
      catch-up backup succeeds after restoring config.
- [ ] **Test Linux Compose shutdown.** Verify `docker compose` restarts and the 30-second
      `stop_grace_period` on a Linux host ([`plan.md`](plan.md#6-open-questions)).
- [ ] **Fresh-machine off-site restore drill.** Restore the latest encrypted off-site backup onto a
      separate machine using only the recovery kit and `RESTIC_PASSWORD`, verifying all manifest,
      Skill/Memory, and balance checks pass.
- [ ] **Complete phone tailnet access & PWA share target.** Reach `https://<host>.ts.net` from an
      Android phone over Tailscale, sign in as owner, and share a GPay/PhonePe/Paytm screenshot
      into the installed PWA (`web/src/sw.ts`).
- [ ] **Test real Hinglish voice capture.** Configure `STT_*`, record real Hinglish voice notes,
      and verify payee-context accuracy (`STT_PAYEE_CONTEXT=1`).

---

## 2. Wave 1 (`v1.0` Self-Host Core Backbone) ship gates

- [ ] **Storage, encryption, and upgrade parity.** Verify clean upgrade from `v0.5.0`, parity
      between `DockerWorkspace` (Compose) and `MxcWorkspace` (bare-metal), app-level `AES-GCM`
      encryption on `oauth_tokens`/`pii_vault`/API keys, and full backup/restore including Plugins,
      Skills, and Memory.
- [ ] **AI-agent-first & human-friendly onboarding (two-stage).** A new user (acting directly or
      via their AI coding/setup agent using Arno's install docs) goes from install to connected LLM
      (`BYOS` ChatGPT OAuth, `BYOK`, or local Ollama), optional Google Workspace plugin (`BYOC`
      `In production` unverified), and a Day-1 snapshot in **15 minutes or less** (Stage 1 honest
      baseline with explicit gap/age notes), then deepens seamlessly to real statements + Google
      Workspace context (Stage 2).
- [ ] **Problem-statement evals (`P1–P5`).** Automated `pydantic_evals` across all 3 Full-Life
      Synthetic Personas (urban salaried with EMIs/cards/trips, thin-buffer salaried earner,
      freelancer with irregular income/renewals)—covering `pass^3` stability and negative/refusal
      evals—achieve **>= 90% task pass rate**, **>= 95% honesty/refusal accuracy**, **0 untraced or
      hallucinated financial figures**, and **within ₹1 or 0.01% math accuracy** on `P4` fine-print
      calculators.
- [ ] **Plugins, full Agent Skills, Memory & unified Permissions.**
  - Google Workspace Plugin (per-app toggles over official hosted MCP endpoints) + `BYO-MCP` pass
    end-to-end tests with `MCPToolset` `elicitation_callback`.
  - Inbound `arno mcp` enforces the unified 4-Tier Permission Matrix using MCP `2026-07-28` form
    elicitation (Tier 2) and URL elicitation (Tier 3/secrets) and **fails closed** on clients
    without elicitation support.
  - Bounded `MEMORY.md`/`USER.md`, pre-compaction extraction, BM25/FTS recall, and **>= 3 full
    versioned `SKILL.md` Skills** (`scripts/`, `references/`, `assets/`) pass creation, Tier-2
    diff approval, sandboxed execution, and rollback tests.
- [ ] **Multimodal Reversible PII Vault (`$0` `presidio-evaluator`).**
  - Ring-1 secret/ID recall (PAN, Aadhaar Verhoeff, cards, accounts, OTPs, tokens): **>= 99.5%**.
  - Ring-2 personal-identifier recall (names, emails, phones, addresses incl. unseen Gmail names):
    **>= 92%**.
  - Ring-3 Indian-merchant false-positive rate (`HDFC`, `ICICI`, `SBI`, `Kotak`, `Tata`, `Bajaj`,
    `Swiggy`, `Zomato`, `Airtel`, `Jio`): **< 1%**.
  - Digital PDF & image/OCR redaction (`presidio-image-redactor`), preset switching (zero vendor
    lock-in), and SQL/draft pre-send leak guard pass with **0 leaked tokens**.
- [ ] **`json-render` Generative UI & downloadable artifacts.** Interactive `json-render` widgets
  recalculate strictly via FastAPI endpoints under strict CSP; all 7 formats (`.pdf`, `.xlsx`
  live formula check with zero `#REF!`/`#VALUE!`, `.docx`, `.pptx`, `.png`, `.svg`, `.csv`) pass
  Brain validation, bundle Apache-2.0 Core Document Skills, and download cleanly from chat cards.
- [ ] **Zero-telemetry observability, cost transparency & performance budgets.**
  - Layer 1 Flight Recorder (`<= 40 MB`, all 8 subsystems), React `ErrorBoundary`, `arno doctor
    --bundle`, and Inspect-Before-Send Presidio scrubbing pass end-to-end tests; opt-in OTLP
    exports cleanly to Phoenix and `.NET Aspire Dashboard`.
  - UI displays live cost, context %, and cache state (`hot`/`cold`, hit ratio %) with
    configurable spend caps and no arbitrary user message cutoffs.
  - Measured latency meets targets: `TTFT <= 2 s`, single-tool lookup median `<= 8 s`,
    multi-tool/plugin/what-if median `<= 20 s`; REST reads p95 `<= 150 ms`, engine/recalc p95
    `<= 250 ms`, zero-N+1 SQL (`<= 10` queries/page at 60k-row scale via `EXPLAIN (ANALYZE,
    BUFFERS)`), client `INP <= 100 ms`, Presidio text p95 `<= 15 ms`.
- [ ] **Live human proof & freeze.** **14 consecutive days** of daily real-life owner use (`>= 90%`
  live category accuracy in `undo_log` without spreadsheet/mental-math fallback), **>= 3 external
  alpha testers** installing from docs alone (human or AI-agent-assisted) with zero blocker bugs,
  and a **7-day code freeze**.

---

## 3. Native Desktop (`v1.1`) ship gates

- [ ] **Zero-Docker, zero-virtualization packaging.** Tauri v2 installer bundles FastAPI + native
  `postgresql_embedded` + `MxcWorkspace` (`microsoft/mxc`) cleanly on Windows 11 24H2+, macOS,
  and Linux with zero Docker or Hyper-V/WHP/WSL2 dependency (failing securely on unsupported
  Windows 10 builds).
- [ ] **Portability & Desktop diagnostics.** Portable `pg_dump`/`restic` round-trip verified
  between `v1.0` Self-Host and `v1.1` Desktop; Tauri Rust panic hook, `tauri-plugin-log`,
  startup-error dialog, and Support Bundle export verified; Stage 1 onboarding **<= 5 minutes**.

---

## 4. Native Mobile (`v1.2`), Waves 2–3 (`P6–P11`), & Horizon B gates

- [ ] **Native Mobile (`v1.2`).** Capacitor thin client shares the React UI, connects reliably over
  Tailscale/LAN to `v1.0` Self-Host and `v1.1` Desktop, and passes native push notifications, OS
  share-sheet capture, biometric lock, and local crash-log bundle export.
- [ ] **Wave 2 (`P6–P8`).** Built-in `AMFI` NAV + `casparser` (`P6`) and Top 10 curated finance
  plugins ([`planning/domain-notes.md`](planning/domain-notes.md)), Browser MCP in user's
  signed-in session (`P7`), and Notes/Tasks MCP (`P8`) pass accuracy and permission-matrix evals.
- [ ] **Wave 3 (`P9–P11`).** Deterministic India Income-tax Act, 2025 engine (`P9`), Protection
  fine-print decoder (`P10`), and explicitly confirmed Tier-3 payment-intent pilot (`P11`) pass
  end-to-end evals.
- [ ] **Horizon B (Mature OSS, zero telemetry).** **1,000+ GitHub stars**, active GitHub
  issues/discussions, **5+ merged external community PRs** (plugins, country packs, or `SKILL.md`
  skills), and zero unresolved daily-use blockers.
