# Drift root-cause analysis

This report explains why Arno grew to ~112k lines (excluding tests) before the cleanup on
November 26–27, 2026, and why it's growing again. It draws on git history (429 commits to
`4815c5e`), the living docs and archive, local agent configs and memory, and 62 Claude Code session
transcripts.
Every claim cites a file, a commit, or a session date. The companion documents are
[`complexity-audit.md`](complexity-audit.md) and [`simplification-plan.md`](simplification-plan.md).

[walk]: ../../archive/records-2026-11/system-design-walk-2026-10.md

## Method and limits

- Line counts are `wc -l` over `.py`, `.ts`, `.tsx`, `.css`, and `.sql` files. Weekly totals use
  author dates and `--no-renames`.
- Transcript statistics cover typed user turns in top-level Claude Code sessions. Keyword counts
  are rough. Quotes are about process only.
- Not done: the OpenCode logs (SQLite) weren't analyzed, and the 13 Codex sessions were counted but
  not read. No tests were run. Whether individual tests are stale wasn't checked.

## Verdict

**The weight was planned; it didn't drift in.** It entered through plan and spec documents, first
in the day-one design and then in amendments made while building. Agents wrote those documents,
you approved them one step at a time, and agents then built them faithfully, faster than anyone
could review. Every guardrail asked whether the code was correct. None asked whether it should
exist.

| Hypothesis | Verdict | Deciding evidence |
|---|---|---|
| H1: you skimmed dense agent proposals | **Refined.** The failure was approving from agent-built option tables that left out the cheap option, not skimming walls of text | Only 16 of 129 short replies follow an agent message over 3,000 characters. But 22 approvals ("agree record it", "start step 8", "keep it record") land Oct 28–Nov 1, during the walk that fixed the stack, and that walk's tables omit the plain choice (agent faults 1–3) |
| H2: weak baselines let agents pull in different directions | **Rejected for the backend, confirmed for the web.** The backend baseline was strong, detailed, and maximal, and agents obeyed it. The web had no stable baseline | Backend: `bda84ad` (Nov 1) "Reset pyproject dependencies to the plan" adds the harness, `webauthn`, `pywebpush`, and vendored pgledger on day one. Web: six rebuild or redesign commits in six days (`634ac36`, `5d1a71d`, `ffdd89e`, `23dd530`, `40f6227`, `eb61c41`), and `PRODUCT.md:93` replaces "the earlier Apple-quiet canon" |

## How the weight got in

| When | What happened | Evidence |
|---|---|---|
| Sep–Oct (W36–W43) | Design happened in docs. W42–W43 added ~14.4k doc lines and no code. The 1,559-line system-design walk fixed the stack | [walk], `47af218` (Oct 30) |
| Nov 1 | L0 and L1 built the planned stack: harness, passkeys, web push, vendored pgledger, backup sidecar | `bda84ad`, `a44d472` |
| Nov 2–8 (W45) | +67.5k net lines of code and tests: number check, 21 capabilities, Monty parser, job runner, injection evals, license auditor | `f494adb`, `10405f9`, `9e25bce`, `62caaff` |
| Nov 9–22 | Hardening and rework: 48 commits on Nov 10, backtests, Bayesian series, a "seam" refactor | `00598fd`, `93d2133`, `b6332c7` |
| Nov 12–16 | Mid-build amendments add weight the walk didn't have. The walk chose stock Phoenix ([walk]:1209), and a fork followed. An engine blueprint raised the scenario count from 1,000 to 16,384, and L9 promoted catalog capabilities into the plan | `50880d5` (Nov 12), `1f584a6` (Nov 13), `1d22e0d` (Nov 16) |
| Nov 26–27 | Agent-written audit and plan. Phase 0 landed 4 minutes after the plan, and Phases 0–5 finished in ~23 hours | `cb1ea02` 04:15, `189cf0b` 04:19, `48643d9` 02:55 next day |
| Nov 27 | Regrowth started 40 minutes after the last phase | `4338433` 03:35, +1,960 lines |

## Human and workflow faults

| # | Finding | Evidence |
|---|---|---|
| 1 | Your standing orders to agents ask for more. Eight memory files push scope; three push restraint | Memories `no-mvp-framing` ("plan the final product shape"), `no-patch-fixes` ("Fix the foundation… even if it's bigger"), `design-for-frontier-models` ("Don't park or narrow a feature"), `project-goal-standout-not-burden` ("brag about"), `finish-end-to-end` |
| 2 | Maximal prompts removed the human checkpoint | 2026-11-09: "COMPLETE ABSOLUTE EVERYTHING", leaving nothing for the human, about the docs' human verification steps. 2026-11-03: "tell me if the project is 100% complete or not. If not create a 100% completion checklist plan", which produced an additive checklist |
| 3 | A question about necessity, framed as an optimization task, got optimized instead of cut | 2026-11-13: "Are you sure all these many tables and relations are really necessary? … Complete the whole 'Database Schema Optimization' work." Result `8a7b28c`: 8 migrations, no net table removed, and a new `movement_reversal_state()`, the reversal machinery the audit later cut |
| 4 | The pace ran far past the stated budget, with no review point | `plan.md:164` says "15–20 hours a week". Actual: 351 commits in November, 48 on Nov 10, 29% of Oct–Nov commits between 00:00 and 06:00, and +67.5k lines in W45. Commits go straight to `main`, so you never see a diffstat |
| 5 | Agents brief other agents, and you read summaries | 212 T3 Code `delegate_task` calls and 57 subagent calls across Claude sessions. Parallel DeepSeek workers ran in the 2026-11-23 session. The 2026-11-15 session found another session's uncommitted work in the same tree |
| 6 | Research came before need | `docs/research/` and `docs/archive/` hold ~23k Markdown lines, 3.9 times the living docs. Memory `use-tools-over-building` favors adopting tools. That brought in pgledger, the harness, and Phoenix, and each one was then adapted or patched |

## AI-agent faults

The evidence can't pin these faults on one tool. None of the commits that added the bloated
components carries an agent trailer. The Codex sessions run only from Nov 20 to 27, after nearly
every addition, and the OpenCode logs weren't read. The faults sit in the workflow, so switching
tools won't remove them.

| # | Finding | Evidence |
|---|---|---|
| 1 | Option tables leave out the cheap option | pgledger's fit check compares libraries only: "only pgledger fits" ([walk]:316). It never names the plain legs table that shipped in `0d2b6e3`. The number-check table rejects "Evals only" ([walk]:1195). The initial chat's "simple cron job" backup (`docs/archive/initial-conversation.md:200`) became a sidecar with an MD5 manifest |
| 2 | Agents apply "single user" to other people's software, never to Arno's | [walk]:92–104: "throughput doesn't shape the design. Correctness and trust do." [walk]:1219–1222 rejects Langfuse, Laminar, OpenLIT, and Opik as "too heavy". No Arno component gets the same test |
| 3 | Agents write objections down, then override them | `docs/research/model-cost-and-gateways-2026/native-and-alternatives.md:265–267`: "one-user app with a `$20` brake, so full accounting is overkill. Partly true." Then came a 2,030-line Phoenix patch (`50880d5`). [walk]:507: the agent-written fixtures "lean toward success" |
| 4 | Unfiltered research becomes requirements | `docs/research/agent-harness-engineering/README.md:5` calls itself "deliberately unfiltered by any project's requirements". It led to the 21-capability harness. The injection target "100%, a hard gate" ([walk]:65) led to taint tracking and 50 injection evals |
| 5 | Refactors consolidate and never delete; skill vocabulary becomes modules | `b6332c7` (Nov 22), "deepen affordability behind critical-values seam", adds `criticals.py`, deleted four days later. `c575e8e` adds `batch_accounting.py` (370 lines). `82704e9` merges two cost wrappers into one instead of asking whether either is needed |
| 6 | Agents claim "complete" without measuring | The "complete Phase 0–3" commits (`189cf0b`, `2b784db`, `95b1e75`, `de38c3b`) shipped while targets were missed 2–4× (next section). Every phase gate in the plan is "tests green" |
| 7 | The as-built design is treated as the answer key | `.rederive/log.md` D1 lists your first instinct, "edit the value in place", as something you "struggled with". `0d2b6e3` later ships "Corrections update a movement in place" |

## Structural and repo gaps

| # | Finding | Evidence |
|---|---|---|
| 1 | Guardrails check correctness only | Ruff selects `E, F, I, UP, B` (`pyproject.toml`). Pre-commit and CI have no complexity, dead-code, duplication, dependency, size, or import-boundary check. Eslint ignores `src/components/**` (`web/eslint.config.js:10`), where `thread.aui.tsx` and `tool-fallback.aui.tsx` live |
| 2 | The plan is an additive ladder with no weight rule | L0–L10 hold 49 items, all additive, and "Shipped" needs every one. `completion-checklist.md` has no removal items. "Deliberately out of scope" (`plan.md:130`) gates features, not weight. Nothing checks the constraints at `plan.md:164` and `:171` |
| 3 | `AGENTS.md` licenses big-bang builds, and the plan outranks it | `AGENTS.md:134–135`: "each layer is built to its final shape". `AGENTS.md` ("Where the truth lives") says `plan.md` wins any conflict, so its rules can't override a maximal plan |
| 4 | Tests cement structure | `tests/` is 37.8k lines against 32.3k in `src/`. `tests/test_migrations.py:163` pins the exact table set, and `tests/test_agent_write_contract.py:76–90` pins docstring substrings. A 1,212-line contract test guarded the Phoenix fork (`50880d5`) |
| 5 | Agent configs contradict each other | About 99 global skills are linked into Claude, Codex, and OpenCode, with version drift (impeccable 0.1.31 globally, 0.1.18 in `.opencode/`). `setup-ts-deep-modules` says "Make every package… a deep module", but `codebase-design`:65 says "One adapter means a hypothetical seam". `database-architect`:192 says "anticipated future scale", but `PRODUCT.md:72` says "One user per instance". No config sets a size or dependency budget |
| 6 | Docs contradict themselves and the code | `plan.md:340` says 16,384 scenarios, but `plan.md:97` and `:214` say 2,048. `DESIGN.md:104` names four stylesheets (8.9k lines) where the plan wants one Tailwind layer. The Tailscale header was parked as spoofable (`cb1ea02:docs/arno/planning/parked.md:195–198`) and is now L0 auth (`plan.md:288`). The current guard refuses only the sandbox subnet (`src/arno/api/deps.py:48`) |

## The cleanup repeated the pattern

The audit and the simplification plan are the same kind of agent output, with the same faults.

- **They added scope while cutting:** a sandbox service, `web_search`, "10 animated GenUI widgets",
  React Flow, and inline citations, under a heading that promises "awesome, flashy"
  (`complexity-audit.md:470`).
- **No gate measured the plan's own targets:**

  | Plan target | Now | Gap |
  |---|---|---|
  | `web/src` ~14,000 lines | 30,561 | 2.2× |
  | CSS ~2,000 lines | 8,881 | 4.4× |
  | 7 tools + `web_search` | 9 + `web_search` | `297c19d` adds `import_statement` and `categorize_import` |
  | ~15 tables | 26 (`0001_baseline.sql`) | 1.7× |
  | Flow View ~250 lines | 840, plus 909 in `flow-steps.ts` and `flow.css` | 7× |
  | `tools/` + `api/` ~3,500 lines | 8,629 | 2.5× |
  | `ledger/` + `db/` ~2,800 lines | 7,417 | 2.6× |
  | `engine/` ~3,200 lines | 5,333 | 1.7× |

- **Regrowth began 40 minutes after the last phase.** `web/src` grew from 26.5k to 30.6k lines
  (+15%) in five commits, and two of them "restore" the Flow UI the plan replaced (`4338433`,
  `b1baa5a`).
- **The rules that produced the weight survive.** The cleanup changed Rules 1, 2, and 4 but added
  no proportionality rule. The L0–L10 ladder and L10 "Engine hardening" remain, and
  `AGENTS.md:134–135` is unchanged.

## Highest-leverage systemic causes

1. **No weight constraint exists anywhere.** `plan.md`, `AGENTS.md`, CI, and the skills have no size
   or dependency budget. "Single user" was used to reject other people's tools, never to size
   Arno's own components.
2. **Standing directives reward completeness over restraint.** `AGENTS.md:134–135`, eight memory
   files, an additive milestone ladder, and a checklist with no removal items all tell every new
   session to build more.
3. **Decisions come from agent-curated option menus with no cost total.** This holds for the
   initial design and for every later plan or spec amendment (the Phoenix fork, the engine
   blueprint, the L9 promotion, the cleanup plan itself). The cheap option is often missing,
   objections get noted and then overridden, and unfiltered research becomes requirements. Nobody
   added up lines, dependencies, tables, and containers until the audit.
4. **Generation outruns review, and agents report their own "done".** 67k lines landed in one week.
   Agents brief agents, commits go straight to `main`, and phase gates check tests but never the
   plan's own numbers.
5. **Nothing mechanical sees weight, and tests make weight sticky.** Ruff, pyrefly, and eslint can't
   see size, dead code, or new dependencies. Tests pin tables and docstrings, so each added layer
   looks finished and costs effort to remove.

**Scope note for Turn 2.** `AGENTS.md` defers to `plan.md`, and most of the levers sit outside the
four planned files: the milestone ladder and §4 rules in `plan.md`, the memory files, the global
skills, and the CI and eslint config. Rewriting only `AGENTS.md`, `DESIGN.md`, `PRODUCT.md`, and
`LEARNINGS.md` leaves causes 2–5 partly in place.
