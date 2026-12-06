# Parked features

This document owns features kept deliberately out of Arno's active scope behind
[`plan.md`](../plan.md) §2 and [`product-spec.md`](product-spec.md), each with its rationale,
future shape, and revisit trigger; see the
[archived capability catalog](../../archive/planning-2026-11/capability-catalog.md) for older
unbuilt proposals.

Several items formerly parked here—Desktop and Mobile apps, Google Workspace integration,
Investments/CAS/Broker MCP, Tax engine, Locale packs, Notes/Tasks, Browser MCP, and MCP
client/server—were promoted into `v1.0–v1.2` in [`product-spec.md`](product-spec.md) and
[`plan.md`](../plan.md).

_Parked_ does not mean rejected: every entry names the condition under which it returns. Moving an
item out of this file requires a `plan.md` decision that passes the problem-statement guardrails in
[`AGENTS.md`](../../../AGENTS.md); nothing is built directly from here.

---

## Surfaces

### Chat-app bridges (Telegram, Signal, WhatsApp)

**Why parked:** Daily mobile capture and alerts use the Arno Web PWA until the native Mobile App
ships in v1.2, avoiding third-party messaging onboarding friction and privacy/ban tradeoffs
(Telegram Bot API chats are not end-to-end encrypted, and unofficial personal WhatsApp bridges
risk permanent account bans).

**Future shape:** Opt-in official adapters or share-sheet integrations that forward messages to
the unified backend API without compromising account safety.

**Trigger:** Users demonstrate a concrete daily need for third-party messaging capture after trying
the Web PWA and native Mobile App.

### Real-time voice conversation

**Why parked:** Push-to-talk voice notes cover mobile capture. Spoken back-and-forth adds streaming
audio, text-to-speech, and latency engineering—a separate project.

**Trigger:** Voice notes become the owner's primary way of logging transactions.

### Editable panels

**Why parked:** Chat edits support undo and run through the same ledger functions; maintaining one
editing path reduces code. Imports and settings remain directly editable.

**Trigger:** A recurring edit proves clearly slower in chat than in a form.

---

## Capture

### SMS autocapture

**Why parked:** On-demand and scheduled Gmail extraction (`P1`), Web PWA capture, photos, and
bank statements cover transaction capture without parsing noisy Android SMS alerts. Open-source
SMS-to-webhook forwarders or native Mobile capture remain options if needed later.

**Trigger:** Statement reconciliation repeatedly reveals a large share of unlogged transactions
whose omission makes affordability verdicts wrong.

### Balance nudges

**Why parked:** Balances update from statements and explicit statements of balance only, and the
agent always states balance age beside figures.

**Trigger:** A verdict turns out wrong because a balance went stale and its age was missed.

### Receipt line items

**Why parked:** One transaction per photo keeps capture fast and focused.

**Trigger:** Questions such as `"How much did I spend on household items inside grocery runs?"`
arise regularly and cannot be answered from whole-receipt totals.

---

## Money features

### Multi-currency accounts

**Why parked:** Each Arno instance uses one configurable home currency in v1.0 (`INR` first), and
foreign purchases are recorded at the charged home-currency amount. Holding balances in multiple
foreign currencies requires FX rate sourcing, historical valuation, and unrealized FX accounting.

**Trigger:** The owner holds active foreign-currency accounts or earns recurring foreign-currency
income that must be tracked natively alongside home-currency balances.

### Multiuser households and family accounts

**Why parked:** Arno serves one user per instance across all of their accounts, money, and life
context. Ownership touches every table and permission boundary, so adding household roles upfront
slows down single-user polish.

**Trigger:** Real demand arises from users wanting to manage shared family or household accounts in
one Arno instance.

### Category budgets

**Why parked:** The projection engine, safe-to-spend figure, and spending baselines answer
`"Am I overspending?"` without rigid category caps.

**Trigger:** Users repeatedly ask `"How much is left for dining this month?"`.

---

## Proactive

### Daily, monthly, and payday briefings

**Why parked:** A weekly briefing already ships as the default scheduled question
(`sq_weekly_briefing`), alongside template-based Daily, Weekly, and Monthly **Recaps**
([`data-and-engine.md`](../specs/data-and-engine.md#recaps)), due reminders, and risk warnings.
Daily, monthly, and payday prose briefings would add notification noise and inference spend.
The owner can already schedule any of them as a scheduled question.

**Trigger:** The owner repeatedly asks the same open-ended question between recaps.

### Anomaly detection: Large transactions and category spikes

**Why parked:** Reliable thresholds require months of real history, and recurring-charge detection
plus price-change alerts already cover the main failure mode.

**Trigger:** A large or unusual charge slips past unnoticed.

---

## Platform

### Dedicated AI gateway

**Why parked:** Native Pydantic AI providers and `genai-prices` cover the supported provider set,
and OpenCode needs only a narrow accounting adapter. A gateway does not solve billing-unit,
missing-usage, or tracing needs (Phoenix is the opt-in `obs` profile) ([`cost-tracking.md`](../specs/cost-tracking.md)).

**Trigger:** A demonstrated need for shared credentials, routing, or centralized admission across
multiple applications, or a tested gateway that materially simplifies the provider boundary.
Re-verify license, persistence, cost parity, and failure semantics before adopting one.

### Public-internet access

**Why parked:** Tailscale keeps the instance off the public internet. Although Arno already ships a
strict Content Security Policy in `src/arno/api/middleware.py`, staying tailnet-only avoids
password-plus-TOTP fallback authentication, hashed recovery codes, login lockout, and public
internet exposure.

**Future shape:** Caddy for automatic HTTPS, Argon2 password plus TOTP fallback via `pyotp`, hashed
recovery codes, and login rate limiting alongside the existing security headers.

**Trigger:** A user requires access without Tailscale.

### Non-Google mail and calendar suites (Microsoft 365 and universal IMAP/CalDAV)

**Why parked:** v1.0 builds first-class Google Workspace integration via Google's official hosted
Streamable HTTP MCP endpoints rather than maintaining a universal IMAP/CalDAV fallback upfront.
Users on other stacks (including personal Microsoft 365 Graph MCP) can attach custom MCP servers
via `+ Add` (`BYO-MCP`) in the meantime.

**Trigger:** v1.0–v1.2 ship and users request first-class Microsoft 365 or other major suite
connectors.

### Shared verified Google OAuth client (CASA Tier-2)

**Why parked:** Personal BYOC keeps OAuth credentials in each user's own personal Google Cloud
project (`In production` unverified), avoiding the annual \$500–\$4,500+ CASA Tier-2 lab audit and
keeping client secrets out of the open-source repository.

**Trigger:** Distribution requirements call for a centrally verified shared Google OAuth client.

### Granular per-entity PII scrubbing controls

**Why parked:** v1.0 ships a simple master ON/OFF toggle for the Reversible PII Vault (ON by
default for cloud LLMs, OFF for local setups) to avoid settings bloat.

**Trigger:** Users request per-entity or per-provider scrubbing rules after using the ON/OFF
toggle.

### Encryption inside the database

**Why parked:** Host disk encryption protects against a stolen drive, `restic` encrypts backups,
and app-level `AES-GCM` encrypts secret tables (`oauth_tokens`, `pii_vault`, API keys). Community
PostgreSQL provides no built-in transparent data encryption across Windows/macOS/Linux; Percona
`pg_tde` remains an optional self-host choice for Linux Docker VPSes. (SQLite + SQLCipher was
rejected in Wave 1 of the Architecture Design Review.)

**Trigger:** Deploying Arno on a third-party VPS where the hosting provider can inspect the running
disk, or adopting an embedded local database in the Architecture Design Review.

### arm64 images

**Why parked:** `amd64` covers the owner's machines.

**Trigger:** A self-hoster needs to run Arno on a Raspberry Pi or an ARM VPS.

### Egress proxy

**Why parked:** Web search sends a query string and web fetch requests a URL; the sandbox has no
network route. An allowlisting proxy would restrict the pages web fetch can reach and add a
service to maintain ([`architecture.md`](../architecture.md)).

**Future shape:** An internal Docker Compose network paired with an allowlisting proxy sidecar
following
[Hermes network isolation](https://hermes-agent.nousresearch.com/docs/user-guide/egress/network-isolation),
allowing only configured LLM, speech, vision, webhook, Tailscale, and backup hosts.

**Trigger:** A tool or bridge sends more than a search query off the host, or a supply-chain
incident occurs.

### Job library

**Why parked:** One process and a plain PostgreSQL table run Arno's scheduled jobs in roughly 80
lines of code ([`platform.md`](../specs/platform.md#scheduler-and-background-tasks)). A dedicated queue library
pays off only with multiple concurrent workers.

**Future shape:** Evaluate a Postgres-backed async queue compatible with `asyncpg` (such as
Procrastinate or `pgtask` once mature). Existing job handlers are already idempotent and stay
unchanged.

**Trigger:** Arno needs a second worker process, or edge cases in the custom loop start costing
maintenance time.

### Direct Claude Agent SDK consumer-subscription runtime

**Why parked:** Anthropic prohibits and server-side blocks consumer Claude Free/Pro/Max/Ultra
OAuth tokens in third-party apps. Instead, Arno exposes a local Arno MCP server so Claude
Pro/Max subscribers can connect official Claude Desktop or Claude Web clients directly with zero
ban risk.

**Trigger:** Anthropic introduces an official third-party subscription plan-sharing OAuth protocol
analogous to OpenAI's `Sign in with ChatGPT`.

### Hidden memory extraction and semantic search (mem0-style)

**Why parked:** Arno's declarative memory consists of bounded, visible, undoable `MEMORY.md` and
`USER.md` entries stored in Postgres (`PostgresMemoryStore`) plus BM25/FTS recall over past
threads. A hidden `mem0`-style extraction store running on every turn risks creating a second,
stale source of truth beside the ledger.

**Future shape:** `pgvector` embeddings over conversations and typed memories inside the existing
PostgreSQL database.

**Trigger:** Keyword search over past conversations repeatedly misses prior context, or the owner
keeps repeating facts that never get captured as typed memories.
