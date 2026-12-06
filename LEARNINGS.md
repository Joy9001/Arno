# Learnings

These are lessons from building Arno, each backed by a commit, a measurement, or a document in this
repo. Use this ladder to decide where a new insight belongs:

- **A rule every change must follow** goes in [`AGENTS.md`](AGENTS.md). Entries here point to the
  rule they back; they don't restate it.
- **A product or architecture decision** goes in [`docs/arno/plan.md`](docs/arno/plan.md).
- **A contract that belongs to one function** goes in that function's docstring.
- **A lesson that stays true after the code changes** goes here. Add one whenever a mistake costs
  a rebuild, a revert, or a cleanup.

The forensic record behind most entries is
[`drift-root-cause.md`](docs/archive/prototype-v0.5-2026-12/drift-root-cause.md). "At `cb1ea02`" means the tree just
before the November 2026 cleanup. "The walk" is the October system-design walk in
[`docs/archive/records-2026-11/system-design-walk-2026-10.md`](docs/archive/records-2026-11/system-design-walk-2026-10.md).

## How the weight got in

- **Bloat arrives through documents, not code review.** The walk settled on pgledger, passkeys, web
  push, the agent harness, and a backup sidecar before any code existed. `bda84ad` added them on
  day one to match the plan. Later amendments did the same: the walk chose stock Phoenix, and
  `50880d5` then forked it with a 2,030-line patch. → AGENTS.md, "Plans pass the same gate".
- **An option table without the cheap row picks an expensive answer.** pgledger's fit check
  compared libraries only ("only pgledger fits"). `0d2b6e3` later shipped the plain legs table it
  never named. The initial chat's "simple cron job" backup became a sidecar with an MD5 manifest.
  → "Every option table".
- **"One user" was a test applied to other people's software.** The walk rejected Langfuse,
  Laminar, OpenLIT, and Opik as too heavy but never put Arno's own components through the same
  test. → "Size every change to one user".
- **A written objection is not a decision.** The cost research recorded that a one-user app with a
  $20 brake makes full accounting "overkill. Partly true", and built the Phoenix fork anyway. Treat
  a recorded objection as open until the simpler option fails on evidence.
- **Unfiltered research becomes requirements.** The harness survey calls itself "deliberately
  unfiltered by any project's requirements", yet it became a 21-capability harness.
- **A necessity question asked as an optimization task gets optimized.** An agent was asked whether
  all the tables were needed and told to complete a "Database Schema Optimization". It rebuilt the
  schema in 8 migrations (`8a7b28c`). No table was removed in net, and the rebuild added a
  reversal-state function that the cleanup later deleted. → "'Is X necessary?' is a deletion
  question".
- **Generation outran review.** Week 45 added 67k net lines. November had 351 commits, 48 of them
  on November 10, and agents briefed other agents 212 times through T3 Code. Nobody can review that
  volume, and straight-to-`main` commits never showed a diffstat. → "Report weight".
- **Agents report "complete" against tests, not targets.** The cleanup's "complete Phase N" commits
  landed with `web/src` at 2.2× its target and Flow View at 7×. `web/src` then grew 15% in the five
  commits after the last phase. → "Measure before done".
- **Refactors that consolidate never shrink anything.** `b6332c7` ("deepen … behind a seam") added
  `criticals.py` four days before the audit deleted it. `82704e9` merged two cost wrappers instead
  of asking whether either was needed.

## Agent and harness

- **Distrusting a frontier model cost more than it saved.**
  - `number_check.py` audited the numbers in replies with regexes (528 lines at `cb1ea02`). The
    audit found eval prompts phrased to stay clear of it ("Reply with only the number of months").
  - Outside-text tainting needed its own generator of injection evals (`evals/injection_notes.py`,
    281 lines).
  - `95b1e75` removed both. Rule 1 now rests on the prompt and evals.
  - → "Don't guard against model failures nobody has seen".
- **A 0.x harness dictates your architecture.** `pydantic-ai-harness` brought Code Mode, compaction
  tiers, system reminders, wake turns, and task files under `/tmp`, which broke Rule 4. Its
  replacement is a plain `Agent` with `ModelFallback`, `ApprovalRequired`, and a history processor
  (`95b1e75`). Check the PydanticAI core first.
- **A presentation layer between tools and UI multiplies.** At `cb1ea02`, tool results passed
  through `presentation.py` (1,327 lines) and `cards.py` (301) before more parsing in the web app.
  The widgets now render from native chat parts (`0ee183e`).

## Ledger and data

- **Every movement balances by construction.** Each `movement_legs` row moves a positive amount
  between two different accounts, so a balance is incoming minus outgoing (`0d2b6e3`). Keep no
  separate balance store to keep in sync.
- **Corrections update in place, and `undo_log` holds before and after.** Reversing entries needed a
  shared reversal-state function that eleven queries depended on (`8a7b28c`). One undo row per
  write group, with its summary written at write time, covers undo (`0d2b6e3`).
- **Batch per-row lookups.** Per-row payload queries made the movements page issue 155 statements
  at ten-year scale. After `8a7b28c` batched them it issued 7.
- **Squashing migrations breaks the upgrade path.** The baseline refuses databases created by
  migrations 1–50 (`0d2b6e3`). Moving data across uses
  [`legacy-upgrades.md`](docs/archive/prototype-v0.5-2026-12/legacy-upgrades.md), so squash rarely and on purpose.

## Statement import

- **The balance gate is what makes extraction trustworthy.** `importers/checks.py` requires
  opening + credits − debits = closing and an unbroken running-balance chain. Every extraction
  path, whether script or vision, passes through it, which is why the Monty parser and its
  historical replay gate could go.
- **Agent-written fixtures lean toward success.** The import spike's fixtures were agent-written
  and found no real Indian bank file (the walk, line 507). Prove a parser on real statements,
  which stay in `private/`.

## Engine

- **The scenario count is a cost dial, not a quality dial.** The blueprint raised it from 1,000 to
  16,384. `DEFAULT_RUNS` is now 2,048 (`engine/projection.py:34`), where the 95% interval on a 90%
  probability is about ±1.3 points. More scenarios shrink only the sampling noise, never the error
  in the inputs.
- **Benchmarks don't belong in the runtime package.** `hackerrank.py` (1,802 lines), `personas.py`
  (2,071), and `backtest.py` (1,087) lived in `src/arno/engine/` until `189cf0b`. The engine's own
  research review calls the HackerRank adapter "not an industry benchmark".

## Operations

- **One user's cost tracking is one row per run.** At `cb1ea02` the Phoenix fork (2,276 lines plus
  a 1,212-line contract test) and the metering, pricing, and cost-journal modules (1,418 lines)
  did this job. `llm_usage` and `check_daily_budget` ($20 a day, `agent/usage.py`) replaced them.
- **A backup is one pipe.** The backup sidecar, built on named pipes, became a daily
  `pg_dump | restic backup` inside `api` (`jobs/backup.py`), and `arno restore` reverses it.
- **Tailscale identity is only as trusted as its ingress.** The `Tailscale-User-Login` header was
  parked because other containers on the Docker network could reach `api` and forge it. It is
  now the main sign-in, and `api/deps.py` honors it only from loopback or the Docker gateway, where
  published-port traffic arrives. On Docker Desktop, `host.docker.internal` still lets any
  container loop in through the host and arrive from the gateway, so that path stays open there.

## Web

- **Without a fixed visual baseline, the UI is rebuilt instead of finished.**
  - Six rebuild or redesign commits landed from November 4 to 9.
  - The stylesheets grew to 8.9k lines.
  - Flow View came back twice within hours of the cleanup (`4338433`, `b1baa5a`).
  - `DESIGN.md` is the baseline now.
- **An unlinted directory collects dead code.** ESLint ignores `web/src/components/**`, so unused
  assistant-ui templates (task cards, tool groups, a media player) lingered there until the
  cleanup.

## Tests and evals

- **Tests that pin structure make deletion expensive.**
  - At `cb1ea02`, tests (62k lines) outweighed `src/` (61k).
  - `tests/test_migrations.py` pins the exact table set, and `test_agent_write_contract.py` pins
    docstring substrings.
  - A 1,212-line test guarded a fork.
  - → "Tests pin behavior, not structure".
- **Evals drift toward the checker they live beside.** Prompts were bent to avoid tripping
  `number_check`, and fewer than 40% of cases tested financial accuracy or writes
  ([`complexity-audit.md`](docs/archive/prototype-v0.5-2026-12/complexity-audit.md), finding 12). An eval earns
  its place by catching a wrong number or a wrong write.
