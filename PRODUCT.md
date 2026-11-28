# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person per instance: the self-hoster who runs their own copy and wants their whole financial
picture in one place. There are no household accounts and no roles.

Daily use happens on the phone, through the installed PWA, for chat, photo and voice capture, and
the inbox. Statement imports, settings, and long review sessions happen in a desktop browser.

Arno is India-first:

- Rupee amounts with lakh and crore grouping.
- Indian bank statements and UPI-heavy spending.
- Chat in English, Hindi, or Hinglish.

No second country is supported.

## Product Purpose

Arno holds the whole financial picture: accounts, cards, obligations, goals, and the people you
owe or who owe you. It answers any question the data supports, including whether you can afford
something and what it would cost you.

It exists so its owner can stop doing mental math and stop maintaining a spreadsheet. Success is
four weeks of daily use without falling back to either, and someone else installing it from the
docs alone.

## Positioning

Arno is a private, self-hosted, single-user finance agent, not a cloud aggregation app. Three
things set it apart, and a neighbor could copy the chat interface but not truthfully claim all
three:

- **Your data never leaves your machine** except for model calls, web searches and fetches,
  backups, and optional notifications.
- **Every verdict is computed in code, with a stated probability.** Affordability comes from a
  seeded projection over a double-entry ledger, never from the model's guess.
- **Every figure is traceable to a query, a projection, or a script it ran.** Citations link
  answers to web sources and ledger rows.

## Operating Context

- **Hosting:** Docker Compose on hardware the owner controls (a laptop, mini PC, or VPS), reached
  over a private Tailscale network and never the public internet.
- **Sign-in:** Tailscale identity or an optional passphrase cookie. Admin commands run on the host,
  not over HTTP.
- **State:** PostgreSQL holds everything: the ledger, plan, people, categorization, settings, and
  conversations. A daily `pg_dump` piped into restic runs inside the API, and `arno restore`
  restores it.
- **Capture:** chat, voice notes, and photos (receipts and UPI screenshots) cover daily spending.
  Monthly statement imports reconcile what daily capture missed.
- **Interface:** the web app is agent-first. Its money and activity panels mostly read. Writes go
  through chat with undo, and imports, schedules, corrections, and settings are the editable
  screens.
- **Proactive help:** an inbox in the app, with an optional webhook for phone alerts.
- **Local option:** a local model and local tracing are optional Compose profiles for owners who
  want nothing to leave the machine.

## Capabilities and Constraints

What's built:

- **Ledger:** multiple accounts with credit-card cycles; fixed and variable income; obligations,
  EMIs, subscriptions, and card installments; goals with deadlines; and a floor the projection
  must not cross.
- **People and assets:** splits with people, and asset accounts updated by hand.
- **Categories and memory:** learned merchant-to-category rules, and agent memory you can edit.
- **Answers:** searchable threads; probabilistic projection and affordability verdicts with
  citations; and web search and fetch for outside facts.
- **Input:** statement import with review; photo and voice capture; and a sandbox for analysis
  scripts.
- **Proactive help:** a weekly briefing and other scheduled read-only questions, reminders,
  nightly risk checks, and recurring-payment detection.
- **Export:** JSON or CSV from the app or the CLI, and a SQL dump from the CLI.

Durable constraints:

- One user per instance. Multi-user households are out.
- India is the only country implemented, and country-specific code lives in `src/arno/india/`.
- The UI is English-only. Chat replies in English by default and switches to the user's language,
  or mix such as Hinglish, only when they write in it.
- Writes land immediately with undo. Three kinds of write ask first: statement imports go through
  a review card, and wide corrections, archiving, and settings changes each take one confirm tap.
- The instance is private-network only, with no analytics, public hosting, or third-party
  telemetry.
- Arno is open source under MIT, with no GPL, AGPL, SSPL, or Elastic code in the shipped image.
- Parked until a revisit trigger in [`parked.md`](docs/arno/planning/parked.md) fires:
  - Platforms: a native Android app, public-internet access, and arm64 images.
  - Scope: multiple currencies or users, editable panels, and a locale-pack interface.
  - Investments and tax: net worth from investment statements, broker APIs, and a tax engine.
  - Other: budgets and SMS and email autocapture.

## Brand Commitments

- The name is **Arno**, and the license is **MIT**.
- The interface is agent-first and expressive. The agent is a living iridescent orb, and answers
  land as bold verdict cards; money is what the agent works on. It is dark, with lime for actions
  and verdicts and cobalt for the user's voice. The computed receipt (verdict, probability, and the
  rows behind it) stays the signature surface. [`DESIGN.md`](DESIGN.md) holds the system.
- The product speaks plainly and precisely, in facts, tradeoffs, and measured results, with no
  hype and no invented proof.
- Chat replies render links as plain text, and external images never load.

## Evidence on Hand

- `arno demo seed` builds a deterministic synthetic persona for demos and evals.
- `evals/` holds the pydantic_evals suite and the demo-persona dataset.

Future work must not fabricate what doesn't exist:

- No real 12-month statement backfill on this machine.
- No published forecast backtest or affordability benchmark.
- No customer testimonials, logos, press, case studies, or usage benchmarks.
- No pricing or hosted-service claims: the product is self-hosted and MIT licensed.

## Product Principles

1. **Code computes; the model explains.** No number is stated without a traceable source.
2. **The complete picture beats feature breadth.** One record for each real money movement, and
   one ledger for accounts, cards, obligations, goals, and people.
3. **Built for one person's money, not a bank's.** Every part is sized for one user on one machine.
   A feature earns its place by changing an answer you rely on, not by matching what larger
   products ship.
4. **Private by default.** Self-hosted, single-user, private network, no analytics, and no hidden
   data paths.
5. **Never move money; never give advice.** Arno records, models, and explains tradeoffs, and
   never recommends investments or products. The owner acts.
6. **State uncertainty honestly.** Probabilities, data quality, and measured error are part of the
   answer, and "no data" beats an invention.
