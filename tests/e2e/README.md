# The end-to-end driver

`tests/e2e/driver.py` runs real user journeys against a real API process on a scratch database.
Unit tests call the agent inside the test process, so they cannot upload a statement, answer a
confirm card, or review and commit an import. This driver speaks the same HTTP the web app speaks,
to a server it starts itself.

It is for a developer or agent checking a change by hand. It is not part of `pytest`; the model-free
part is `tests/test_e2e_driver.py`.

## Start and stop

```bash
export DATABASE_URL=postgresql://app:<pw>@127.0.0.1:5433/arno_e2e_test
export AGENT_RO_PASSWORD=...   # what the app needs to bootstrap
uv run python -m tests.e2e.driver up --port 8123 --seed demo
uv run python -m tests.e2e.driver down
```

`up` refuses any database whose name does not end in `_test`. It runs the migrations, seeds the
synthetic persona when asked, starts `uv run arno serve` on `127.0.0.1:<port>` with jobs on
and a fixed scratch passphrase, waits for `/api/health`, then signs in through
`/api/auth/login`. `--empty` drops the schema first instead of seeding.

The session, base URL, current thread, and the last turn's confirm cards live under `$E2E_STATE`
(default `<tempdir>/arno-e2e-<database>`), as `state.json` plus `server.log`. So separate
shell invocations continue the same conversation.

**`--seed demo` re-seeds and truncates the ledger**, so it is for a first start only. Start the
first turn after it with `chat --new`: the state file keeps the previous run's thread, and
`conversations` survive the truncate, so a turn without `--new` continues a thread whose history
describes rows that no longer exist. To restart a server on the same database — a new port, or a
different `CHAT_BASE_URL` read from the shell — run `up --keep`: it stops the server the state file
records, leaves every row alone, and reuses the session. Without `--seed` or `--keep`, `up` only
migrates and keeps the ledger too.

## Commands

| Command | What it does |
| --- | --- |
| `up --port N [--seed demo] [--empty] [--keep]` | migrate, start the server, sign in with the passphrase |
| `down` | stop the server it started |
| `chat "text" [--file PATH]... [--thread ID] [--new] [--json]` | one user turn, as the composer sends it |
| `approve TOOL_CALL_ID... yes\|no [--thread ID]` | answer the last turn's confirm cards; a two-card turn needs both ids (the server refuses a partial answer; the web never sends one) |
| `undo UNDO_ID` | undo a card's write |
| `imports [--limit N]` | list imports |
| `import ID` | one import's review state, lines, the closing adjustment it would book, and the command that clears each blocker |
| `password ID PASSWORD` | the import card's password path, never through chat |
| `opening ID RUPEES` | the opening the import card asks for, as printed |
| `confirm-transfer ID LINE_ID` | confirm a line is a transfer between your own accounts |
| `resolve ID LINE_ID RESOLUTION [--movement-id M] [--credit-kind K] [--category-id C]` | any other line resolution |
| `commit ID [--confirm-adjustment]` / `reject ID` / `undo-import ID` | finish an import; the flag confirms the closing adjustment the review states |
| `state [--json]` | the ledger summary, straight from SQL |
| `invariants` | `tests.invariants` against the same database |

`chat` prints the thread id, the assistant's text, every tool call with its arguments and result,
every data part (cards, undo ids, import ids), every confirm card with its tool call id, and
the exact next command. `--json` prints the same as one object.

## The journeys

Run these against the seeded persona with a real model. Each journey is one `chat` turn followed by
a check from `state`.

### A spending question

```bash
uv run python -m tests.e2e.driver chat "How much did I spend on food and dining last month?"
```

Pass: the reply states one figure, and `driver state` shows the same category total for that month.

### An expense, and its undo

```bash
uv run python -m tests.e2e.driver chat "I spent 450 rupees on a Swiggy lunch today from HDFC Savings. Log it."
uv run python -m tests.e2e.driver undo UNDO_ID    # the id `chat` printed
```

Pass: `record_movements` returns an `undo_id`, `state` shows the balance and the month's category
total move by 450, and after `undo` both are back to their earlier values.

### A confirm card, and its approval

A lasting or wide write asks first, and nothing is written until the card is answered. The triggers
are `correct_movement` with a `scope` other than `this`, and `update_setup` with `action="archive"`
or `entity="settings"`. For example, ask the agent to archive an account:

```bash
uv run python -m tests.e2e.driver chat "Archive my old Slice card."
uv run python -m tests.e2e.driver approve TOOL_CALL_ID yes    # or `no`
```

Pass: `chat` lists a confirm card with its tool call id and `state` is unchanged. After `yes` the
account is archived, and after `no` the write never lands.

This journey has not been re-run since the rewrite that removed the `preference` tool and the
statement-text gate.

## The truth, read straight from SQL

`state` prints account balances (a card's statement balance says `unknown` until a statement sets
it), this and last month's spending by category, who owes what, active goals, active schedules, and
open imports. It does not call the app's own read paths, so comparing it with what the bot said is
a real cross-check. Spending leaves out reversed movements and the reversal rows themselves by
calling the ledger's own `_effectively_reversed_ids`, so the rule lives in one place: each
movement's sign is one minus its reversal children's, and a pair is cancelled when the signs cancel
(an undo of an undo restores the original).

`invariants` runs `tests.invariants` against the same database.

## How it works

- The chat body is what `web/src/chat/runtime.ts` sends: `{id, trigger, messageId, messages}`, with
  the last message's parts carrying `text` and `data-statement` refs. An attachment is uploaded to
  `POST /api/attachments` with `purpose=document` first, which opens no import, and the part carries only the attachment ref.
- A confirm card is answered with an assistant message whose part has `state:
  "approval-responded"` and `approval: {id, approved}`, which is what the AI SDK sends. The driver
  remembers the card's tool name and input from the turn that offered it, so `approve` needs only
  the tool call id. `tests/test_e2e_driver.py` validates both shapes against
  `pydantic_ai.ui.vercel_ai.request_types.RequestData`, the model the server itself parses with.
- The stream is read as the AI SDK UI message stream: `text-delta`, `tool-input-available`,
  `tool-output-available`/`tool-output-error`, `tool-approval-request`, `data-*`, `error`.

## The smoke test

`tests/test_e2e_driver.py` runs in normal `pytest` with models blocked. It drives a real
sign-in and upload against an in-process app, validates both request bodies against the server's
own schema, and checks that a canned stream becomes tool calls, cards, and confirm cards.

```bash
uv run pytest tests/test_e2e_driver.py -q -n 0
```

## Browser journeys

`tests/e2e/browser_journey.py` reuses the driver's scratch-database guard, migrations, server
start, health wait, state directory, and stop path, then drives the running app with
Playwright. The browser signs in through the real passphrase form.

Playwright is not a project dependency; `--with` installs it only for the journey process. Pin
`1.64.0` if its Chromium revision (`1248`) is already in your local browser cache.

```bash
export DATABASE_URL=postgresql://app:<pw>@127.0.0.1:5433/arno_journey_test
export AGENT_RO_PASSWORD=...

uv run --with playwright==1.64.0 python -m tests.e2e.browser_journey enroll --port 8131 --dry-run
uv run --with playwright==1.64.0 python -m tests.e2e.browser_journey home-vs-chat --port 8131 --dry-run
uv run --with playwright==1.64.0 python -m tests.e2e.browser_journey walkthrough --port 8131 --dry-run
```

`--dry-run` points the model endpoints at a closed loopback port and disables fallback and
background jobs. `enroll` sends its onboarding message and checks for the expected model error.
`home-vs-chat` stops after reading the home block, and `walkthrough` runs in full. Drop the flag for
the real journeys, where `enroll` completes onboarding and asks its first question. `--headed`
shows the window.

Every run resets its database (`--empty` for `enroll`, the demo persona otherwise), starts
`uv run arno serve` on `127.0.0.1:<port>` with a scratch passphrase, and stops it at the end. Screenshots after each step, a full-page HTML dump, and
`summary-<journey>.json` land under `$E2E_STATE/browser/<journey>/`. The same summary is printed
as JSON: journey, passed steps, figures seen, screenshot paths, and the thread id. A failure names
the step it stopped at and exits non-zero.

- `enroll`: empty database, the passphrase form, the first-run message with the account and salary, any confirm card clicked in the UI, then
  "How much can I safely spend before my next salary?" It reads the account balance and salary
  schedule back through the API, then asserts no error banner, a rupee figure in the answer, and
  the home figure equal to the chat card's when both are rendered.
- `home-vs-chat`: the home safe-to-spend block and the chat projection card must show
  the same amount, as-of date, and data-quality notes, string for string.
- `walkthrough`: Home's "What I noticed" cards, one inbox item opened in
  chat, and every Settings section. It never confirms the erase.

Selectors are roles, labels, text, and the components' own `data-slot` / `data-testid` handles. A
streamed turn is done when `[data-testid="thread-surface"]` reports `data-running="false"` and a
new assistant message has landed, not after a fixed delay.

The home is the Ask welcome, its notifications are the "What I noticed" cards, and the inbox is
Activity → Inbox. The demo seed leaves the Slice card without a statement balance, which hides the
whole forecast on the web, and creates no notification; the journey states each card's own ledger
balance and one unread inbox item as fixture setup, then does every step through the UI.

## Limits

- `tests/test_e2e_driver.py` empties every table in `DATABASE_URL`, like every test in this suite.
  Running it against the database you are driving leaves an empty ledger: `up --seed demo` again.
- `state` lists an active schedule with its rule, not its due dates: expanding an RRULE is the
  app's job, not SQL's.
- The driver has no browser, so it checks the wire; `browser_journey.py` is the browser pass.
