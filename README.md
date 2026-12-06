<p align="center">
  <img src="web/public/favicon.svg" width="96" height="96" alt="The Arno orb">
</p>

<h1 align="center">Arno</h1>

<p align="center">
  A self-hosted personal finance agent for India. It keeps your accounts, cards, loans, and goals
  in a double-entry ledger on your own machine, and answers questions about your money in chat.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-d4ff3a?style=flat-square"></a>
  <a href="https://github.com/Joy9001/Arno/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Joy9001/Arno/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Version 0.5.0" src="https://img.shields.io/badge/version-0.5.0-2b59ff?style=flat-square">
</p>

<p align="center">
  <img src=".impeccable/mocks/final/shots/02-thread.png" alt="An Arno conversation: the question 'Can I buy a ₹68,000 laptop on the Slice card?' answered with a 'Yes, with a change' affordability card, a 91% floor probability, and a 90-day projection band." width="100%">
  <br><sub>Interface design comp; the figures are illustrative.</sub>
</p>

## What you can ask

Chat in English, Hindi, or Hinglish, by text or voice.

| You say | Arno does |
|---|---|
| "Can I buy a ₹68,000 laptop on the Slice card?" | Simulates 2,048 versions of the coming months from your own history and answers yes, yes with a change, or no, with the probability of staying above your floor |
| "Where did October go?" | Breaks the month down by category and links the rows behind each total |
| "If I prepay ₹1 lakh on my loan, how much interest do I save?" | Writes a short Python script over your data, runs it in a sandbox, and shows you the script |
| "Paid ₹480 for chai with the team, Ravi owes me half" | Logs the spend and Ravi's share at once, with undo |
| "Every Sunday, tell me what I spent on food" | Schedules a read-only question that answers into your inbox |
| "What's the current RBI repo rate?" | Searches the web without a search API key and cites the source |
| A photo of a receipt or a UPI screenshot | Turns it into one transaction and keeps the image |

It also sends reminders for bills, EMIs, and card dues, and reconciles bank and card statements
through a review screen, reading the rows out of PDF (digital or scanned), spreadsheet, and text
statements. It never moves money, never sees a statement password, and never recommends an
investment.

## How it works

<p align="center">
  <img src="docs/arno/diagrams/readme-how-it-works.png" alt="How an Arno answer is made: your message goes to the agent, which calls plain-Python tools and web search or fetch; the tools read the Postgres ledger, run the 2,048-scenario projection engine, and run scripts in an isolated sandbox, and the reply reaches you with verdict cards and citations." width="100%">
</p>

- The model decides what to compute, and code computes it. Every number in a reply has to come
  from a tool return or a script the agent ran in an isolated sandbox.
- Affordability verdicts come from a seeded projection in plain Python. "Yes" means at least a 90%
  chance your balance stays above your floor, with no goal slipping and no bill missed.
- One Postgres database holds the whole state, with a double-entry ledger enforced by
  constraints. Money is stored in integer paise.
- Text from statements and payee notes is treated as data. Wide changes (category rules for future
  or past rows, archiving, settings) wait for your tap on a confirm card; everyday writes are
  instant and undoable.

The [architecture guide](docs/arno/architecture.md) and [tool reference](docs/arno/specs/tools.md)
go deeper. Decisions live in [`plan.md`](docs/arno/plan.md).

## Install

You need Docker with Compose and an encrypted disk (BitLocker, LUKS, or FileVault), which is what
protects the database at rest. To use Arno from your phone, the host also needs
[Tailscale](https://tailscale.com).

```bash
git clone https://github.com/Joy9001/Arno.git && cd Arno
cp .env.example .env      # fill in the secrets and your chat model; .env.example explains each
docker compose pull api db   # the published images
docker compose up -d         # the first run also builds the sandbox image locally
docker compose logs api   # warns if neither ARNO_OWNER_EMAIL nor ARNO_PASSPHRASE is set
```

Tracing is off by default. To turn it on, fill in the three `PHOENIX_*` secrets and set
`OTEL_EXPORTER_OTLP_ENDPOINT=http://phoenix:6006` in `.env`, then run
`docker compose --profile obs up -d`.

With Tailscale, set `ARNO_OWNER_EMAIL` (your Tailscale login) in `.env`, run
`tailscale serve --bg 8000` on the host, and open the `ts.net` address it prints on your laptop
or phone. Without Tailscale, set `ARNO_PASSPHRASE` (and `ARNO_COOKIE_SECURE=0` over plain `http`),
then open <http://localhost:8000>.

Tell Arno your balances, salary day, and card dues, and it can answer from the first
conversation. To try it on sample data first, run `docker compose exec api arno demo seed` on an
empty instance.

> [!WARNING]
> Keep `RESTIC_PASSWORD` somewhere other than this machine. The daily backups are encrypted with
> it, and without it they can't be read.

The [self-hosting guide](docs/arno/operations/self-hosting.md) covers the rest: models (cloud or
local Ollama), what each provider receives, ports, backups and restore, updates, and
[moving a pre-baseline database](docs/archive/prototype-v0.5-2026-12/legacy-upgrades.md#move-to-the-baseline-schema).

<details>
<summary>The <code>arno</code> command</summary>

Inside Compose, prefix each command with `docker compose exec api`. Restore runs in a one-off
container; pass `--user root` only when reading a root-owned local backup volume on an older
install.

```bash
arno migrate                    # apply pending SQL migrations
arno export --format json       # json, csv, or sql
arno demo seed                  # load the synthetic persona into an empty instance
docker compose run --rm --no-deps --user root api arno restore   # newest backup, verified
```

</details>

## Security and privacy

- Compose publishes only on `127.0.0.1`, and Tailscale provides HTTPS. Nothing faces the public
  internet.
- One user. Tailscale supplies the identity, or an optional passphrase sets a signed cookie.
  Requests from the sandbox network and cross-site requests are refused.
- The agent's SQL runs as a read-only database role with a two-second timeout and no access to
  secrets, attachments, notifications, undo, or usage tables.
- There are no analytics. Traces, when you turn them on, stay on the host in Phoenix. Only
  configured model calls, web searches and fetches, off-site backups, and an optional notification
  webhook leave the machine.

The [security posture](docs/arno/operations/self-hosting.md#security-and-privacy-posture) and
[what leaves the host](docs/arno/operations/self-hosting.md#what-leaves-the-host) list what each
provider receives and keeps.

## Develop

Python 3.14 with [uv](https://docs.astral.sh/uv/); the web app uses Node 24 with pnpm.

```bash
uv sync --dev
docker compose up -d db                       # Postgres on 127.0.0.1:5433
uv run arno migrate && uv run arno serve
pnpm --dir web install && pnpm --dir web dev  # Vite proxies /api to the API
```

Tests need a scratch database whose name ends in `_test`, and they can never call a model.
[`AGENTS.md`](AGENTS.md) lists the checks for each kind of change, and
`uv tool install pre-commit && pre-commit install` runs them as git hooks.

## Status

[`plan.md`](docs/arno/plan.md#what-shipped-means) counts the project as shipped once someone else
installs it from the docs alone and after four weeks of daily use; the
[completion checklist](docs/arno/completion-checklist.md) tracks what's left. India is the only
country implemented, and its logic lives in `src/arno/india/`.

## License

Arno is [MIT licensed](LICENSE). Dependency licenses are checked by hand, and no GPL, AGPL,
SSPL, or Elastic code ships in the Arno image; the optional Phoenix service is Elastic 2.0 and
runs outside it.
Full third-party notices are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
