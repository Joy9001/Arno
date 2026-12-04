# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person per instance: a technical, privacy-minded self-hoster in India who runs their own copy
and wants their complete financial picture in one place. Family and household accounts stay
deferred.

Daily use runs on the phone through the installed web app (PWA) for chat, photo, and voice
capture, and for checking the inbox. Statement imports, settings, and longer review sessions run
in a desktop browser. Chat supports English, Hindi, and Hinglish.

## Product Purpose

Arno holds your accounts, cards, obligations, goals, and the people you owe or who owe you, and
answers any question the ledger supports—including whether you can afford a purchase and what it
costs.

It exists so its owner can stop doing mental math and stop maintaining a spreadsheet. The target
end-state product specification (`P1–P11`) lives in
[`docs/arno/planning/product-spec.md`](docs/arno/planning/product-spec.md).

## Positioning

Three properties set the current `v0.5.0` release apart together:

- **User-owned local data:** Data stays on hardware you control, except for configured model
  calls, web searches and fetches, encrypted off-site backups, and optional webhook notifications.
- **Code-computed affordability verdicts:** Every affordability verdict comes from a seeded
  projection over a double-entry ledger, never from a model guess.
- **Traceable figures:** Every figure in an answer links back to the query, projection, or
  sandboxed script that produced it.

## Operating Context

- **Hosting and access:** Self-hosted via Docker Compose behind a private Tailscale network (or
  passphrase cookie), never exposed to the public internet. You pay your own model provider or run
  an optional local model.
- **Capture:** Chat, push-to-talk voice notes, and receipt/UPI photos cover daily spending;
  monthly statement imports reconcile missed rows through a review screen.
- **Interface and alerts:** Agent-first web app with read-mostly money and activity panels,
  inline undo cards for writes, confirm cards for wide edits or settings changes, and an inbox
  with optional webhook alerts.

## Capabilities and Constraints

Built today in `v0.5.0`:

- **Ledger:** Multiple accounts with credit-card cycles, fixed and variable income, obligations,
  EMIs, subscriptions, card installments, goals with deadlines, a minimum balance floor, people
  splits, and hand-updated asset balances.
- **Categories, memory, and answers:** Learned merchant-to-category rules, editable agent memory,
  searchable threads, probabilistic projection and affordability verdicts with citations, web search
  and fetch, and an isolated Python sandbox.
- **Import, proactive watch, and export:** Balance-verified statement import with review, photo and
  voice capture, scheduled read-only questions, reminders, nightly risk checks, recurring-payment
  detection, and JSON/CSV/SQL export.

Durable constraints and boundaries:

- **Never:** Move money silently, collect statement passwords in chat, recommend investments or
  financial products, or send analytics/telemetry.
- **Target expansion and parked scope:** Unbuilt target capabilities (`P1–P11`) live in
  [`docs/arno/planning/product-spec.md`](docs/arno/planning/product-spec.md); release phasing
  lives in [`docs/arno/plan.md`](docs/arno/plan.md); and deferred items live in
  [`docs/arno/planning/parked.md`](docs/arno/planning/parked.md).

## Brand Commitments

- **Name:** Arno · **License:** MIT.
- **Voice:** Plain, precise, and direct—stating facts, tradeoffs, and measured results with no hype
  and no invented proof. Visual tokens and palettes live in [`DESIGN.md`](DESIGN.md).

## Evidence on Hand

- `arno demo seed` builds a deterministic synthetic persona; `evals/` holds the `pydantic_evals`
  suite; and
  [Urban India Salaried Financial Friction](docs/research/Urban%20India%20Salaried%20Financial%20Friction.md)
  provides independent field-study reference points (not product proof).
- Future work must never fabricate unmeasured benchmarks, live backtests, or user testimonials.

## Product Principles

1. **Code computes; the model explains.** Every figure traces to a verified source.
2. **The complete picture beats feature breadth.** One ledger for accounts, cards, obligations,
   goals, and people.
3. **Built for one person's money.** Features earn their place by changing an answer you rely on.
4. **Private by default.** Self-hosted, private network, no analytics, and no hidden data paths.
5. **State uncertainty honestly.** Probabilities, data age, and measured error belong in the
   answer.

## Accessibility & Inclusion

- **Languages:** English UI with chat in English, Hindi, or Hinglish.
- **Input modes:** Text, push-to-talk voice notes, and receipt/statement photos.
- **Usability:** Plain-language explanations alongside keyboard-accessible web navigation.
