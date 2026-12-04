# Product specification

This specification defines Arno as a target product—who it serves, why it exists, what problems
it solves, and what it refuses to do. Technical architecture, implementation choices, and release
engineering live in [`plan.md`](../plan.md); today's built `v0.5.0` snapshot lives in
[`PRODUCT.md`](../../../PRODUCT.md); and abbreviations are defined in [`glossary.md`](../glossary.md).

## 1. Summary

Arno is a free, MIT-licensed, self-hosted personal finance agent for India that connects your
money and daily life context to give code-computed answers to everyday financial decisions. Built
for digitally active Indian earners whose cash sits scattered across bank accounts, payment apps,
and credit cards, it starts with true safe-to-spend and life-aware affordability (`P2`) and
expands across eleven user problems (`P1–P11`).

## 2. Background

Most personal finance tools fail for two reasons: they require tedious manual logging across dozens
of small digital payments, and they look backward at cleared transactions without seeing what is
coming next in your life. Money is a lagging indicator of life—trips, lease renewals, medical
bills, free trials, and career changes affect your finances before a single rupee leaves your
account.

At the same time, generic AI chat assistants forget your history, guess arithmetic, and lack a
verified ledger, while commercial finance apps often monetize by pushing loans or high-commission
products. Frontier AI models can now read receipts, emails, and calendars in plain English, Hindi,
or Hinglish, while deterministic local code handles every calculation accurately.

## 3. Objective

Give one user a single, trustworthy financial system that replaces mental math and spreadsheets
for daily spending, recurring commitments, and major money decisions—without handing financial
data to ad-driven apps or risking unverified model guesses.

**Alignment:** **India-first, built to extend**—deliver deep fit for Indian banking, payments,
and tax rules first while keeping the product model clean enough to extend to other countries
later.

**Key results (observable without user telemetry):**

1. **Affordability and fine-print accuracy:** Pass automated evaluation suites across all core
   problem areas (`P1–P5` first, then `P6–P11`) with zero untraced financial figures, measured
   against the concrete accuracy and latency targets calibrated in
   [`completion-checklist.md`](../completion-checklist.md).
2. **Time to first verified answer:** Take a new user from installation and a quick Day-1 snapshot
   to a verified, life-aware affordability answer within the onboarding target calibrated in
   [`completion-checklist.md`](../completion-checklist.md).
3. **Open-source adoption:** Grow public community engagement measured through GitHub stars,
   issues and discussions, merged external contributor pull requests (connectors, country packs,
   and reusable workflows), and voluntary user feedback.

## 4. Market segments

Arno serves **one person per instance** (family and household accounts stay deferred until real
demand arises) across two primary Indian segments:

1. **Urban salaried earner:** Juggles multiple bank accounts, UPI apps, credit cards, monthly
   installments, and upcoming life events (trips, lease renewals, family obligations).
2. **Freelancer or variable-income earner:** Manages irregular inflows, overlapping subscriptions,
   client splits, and tax-year uncertainty.

**Constraints:**

- **Operator gap:** Today's prototype requires a technical self-hoster comfortable supplying their
  own AI provider and personal Google credentials; lowering setup friction for everyday earners is
  an explicit product goal.
- **Software vs. model cost:** Arno is MIT-licensed free software; users pay their own AI
  provider or run a local model, bounded by user-set daily and monthly spend limits.
- **Regulatory boundary:** Strategy-opinionated and product-neutral guidance keeps Arno useful
  while staying outside regulated investment-adviser registration territory.
- **Currency:** One configurable home currency per instance (`INR` first); foreign purchases are
  recorded at the charged home-currency amount.

## 5. Value propositions

### Segment 1: Urban salaried earner

- **Who:** An urban salaried worker whose pay arrives in one account while spending flows across
  multiple UPI apps, cards, and recurring debits.
- **Why:** Know how much is truly safe to spend before a month-end crunch or bounced debit hits,
  and decode fine-print offers before committing.
- **What before:** Raw bank balances ignore unbilled card swipes, pending debits, and next month's
  travel or family costs; spreadsheets break under frequent micro-payments; bank advisers and
  free apps push credit or commission-heavy products.
- **How:** Connects statements, email receipts, and calendar context on demand into one verified
  ledger and deterministic forecast, giving clear `yes`, `yes-with-a-change`, or `no`
  affordability verdicts—starting from a quick Day-1 snapshot of balances, salary day, and bills.
- **What after:** Avoidable bounce fees, card minimum-due traps, and month-end surprises drop; you
  act from real numbers without maintaining a spreadsheet.
- **Alternatives:** Spreadsheets (high manual effort), pasting statements into generic AI chats
  (stateless, unverified math), or commercial trackers (privacy anxiety and product cross-selling).

### Segment 2: Freelancer or variable-income earner

- **Who:** An independent worker with uneven monthly inflows, overlapping subscriptions, and
  annual tax and protection blind spots.
- **Why:** Smooth cashflow across lean months, catch silent recurring leaks, and avoid tax-season
  penalties or surprise demands.
- **What before:** Irregular income breaks rigid monthly budgets; forgotten trials and unpaid
  reimbursements slip past; tax and insurance rules are buried in dense disclosures.
- **How:** Combines income/runway forecasting, email and ledger leak audits, peer split tracking,
  and plain-language breakdowns of tax, loan, and insurance fine print.
- **What after:** Clear runway visibility, fewer forgotten renewals, and no unexpected tax-filing
  penalties or under-insured gaps.
- **Alternatives:** Generic AI chats (no persistent cashflow model), accountants (expensive for
  daily questions), or manual spreadsheets.

## 6. Solution

Arno operates in two halves: a **Connecting** layer (opt-in built-in financial and Google
Workspace connectors plus custom user-added connectors) and a **Problem-Solving** engine
(conversation-first, on-demand, and scheduled—never a surveillance dashboard). "Autonomous" means
Arno runs your schedules on its own and acts strictly within your permission tiers.

### Core user problems (`P1–P11`)

- **P1 — Fragmented accounts and tracking fatigue:** Reconcile scattered bank accounts, unbilled
  card swipes, wallets, and cash via statements, email receipts, and quick text, voice, or photo
  capture (honest minimal entry, not silent bank-API auto-sync).
- **P2 — True safe-to-spend, life-aware affordability, and bounce prevention (primary wedge):**
  Combine balances, pending installments, unbilled card spend, and upcoming calendar/email life
  events into verified affordability verdicts and per-account bounce warnings.
- **P3 — Silent leaks, recurring mandates, and peer debts:** Audit forgotten trials, auto-debits,
  duplicate charges, bank fees, and informal splits, and prepare draft cancellations, disputes, or
  reminders.
- **P4 — Fine-print traps and major life-money tradeoffs:** Break down "No-Cost EMI" terms, card
  minimum-due traps, loan disclosures, gross-to-in-hand offers, and runway decisions in plain
  language.
- **P5 — Repetitive financial chores:** Repeating the same monthly audits, reconciliations,
  and check-ins wastes time; capture and reuse approved workflows instead of redoing multi-step
  work from scratch.
- **P6 — Fragmented investments and idle savings cash:** Ingest investment holdings and market
  prices to compute annualized returns, allocation, and idle-cash opportunity cost.
- **P7 — Manual web portal chores:** Automate statement fetches and cancellation flows in your
  own signed-in browser session, pausing for approval before submissions.
- **P8 — Scattered long-term life plans:** Connect personal notes and tasks so multi-month goals
  and commitments inform financial decisions.
- **P9 — Tax filing surprises and unclaimed employer benefits:** Track tax-year liability, regime
  break-even, and employer retirement/benefit options (India first, built to extend).
- **P10 — Insurance fine-print blind spots:** Decode health and life policy limits, room-rent
  rules, job-exit coverage gaps, and savings-linked vs. pure term tradeoffs.
- **P11 — Last-mile settlement friction:** Prepare explicitly confirmed payment intents after a
  verified decision once safe consumer payment rails are available.

### Product behavior and boundaries

- **Rich outputs and accessibility:** Deliver grounded interactive in-chat visuals and downloadable
  reports/spreadsheets backed by verified calculations; support English UI with English, Hindi, or
  Hinglish chat, voice notes, and photos.
- **Consent-aware self-improvement:** Remember durable preferences, facts, and category
  corrections automatically (visible and undoable), and propose new or updated reusable workflows
  and financial rules for user consent without silent drift.
- **Trust, privacy, and companion mode:** Reads run silently; reversible edits and email drafts
  execute with undo; sending messages, wide edits, executable workflow scripts, and external
  writes (including per-app Google Workspace controls) require approval or user-approved rules;
  money movement always requires explicit confirmation. Personal-data masking toggles on or off,
  outbound activity logs stay inspectable, and users set daily and monthly AI spend limits. For
  web portal chores (`P7`), you sign in inside your own browser session; Arno never collects or
  stores passwords. Optionally, Arno can expose its verified financial capabilities to a local
  external assistant (such as Claude Desktop), where the external client acts as the agent
  without Arno's native UI cards, masking, or spend controls.

### Assumptions and open questions

- Users are willing to provide a quick Day-1 balance/bill snapshot and upload periodic statements
  or connect email in exchange for private, verified answers.
- Exact packaging and onboarding friction needed to bridge today's self-hosting operator to
  everyday earners stays open for the Architecture Design Review ([`plan.md`](../plan.md)).
- Provider terms for using consumer AI subscriptions in third-party apps can shift; Arno must
  remain cleanly usable via API keys, supported subscriptions, or local models.

## 7. Release and non-goals

Problem expansion and client platforms advance independently across quality-gated milestones
(detailed in [`plan.md`](../plan.md)):

- **Problem waves:** Wave 1 (`P1–P5`, with `P2` as primary wedge) delivers Segment 1's full daily
  loop plus cashflow and leak visibility for Segment 2; Wave 2 (`P6–P8`) adds investments, web
  portal chores, and long-term life plans; Wave 3 (`P9–P11`) delivers tax, insurance protection
  (completing Segment 2's full value), and explicitly confirmed payment intents.
- **Platform jobs:** **Web** serves the full daily app, statement imports, and mobile web access;
  **Desktop** closes the operator gap by letting users install and run Arno locally without
  developer setup while supporting local and browser workflows; **Mobile** adds native OS
  capabilities the web app lacks (true push notifications, OS share/capture, and offline or
  biometric quick access).
- **Never:** Take custody of money, execute trades, recommend or pick specific market products, run
  ads, analytics, or telemetry, or collect and store banking or portal passwords.
- **Not yet:** Family/household accounts, multi-currency foreign account balances, chat-app
  bridges, non-Google mail/calendar suites, granular masking rules, and shared verified Google
  OAuth distribution (tracked in [`parked.md`](parked.md)).
