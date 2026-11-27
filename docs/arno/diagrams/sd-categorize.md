# Rules label most rows, and the main agent labels the rest

**What it shows:** Categorizing after you commit an import. Clicking **Commit** on the assistant
review card auto-continues chat so the main agent calls `categorize_import`. Deterministic rules
label every row they match (yours first, then the model's earlier answers, plus 60-day refund
matches). Remaining payees return to the main agent in batches, which classifies them (`high` or
`low` confidence) and saves them through `categorize_import` in one undoable write group.

**Diagram type:** Flowchart. No semantic pattern matched.

**What the budget forced out:** Own-account transfers are decided before commit, on the review
card, so they aren't here
([`../specs/import.md`](../specs/import.md#own-account-transfers-and-card-credits)). Payment apps
that never become name rules and stripped payment-rail codes are in
[`../specs/import.md`](../specs/import.md#post-commit-categorization). 5 nodes, 5 arrows; the accent
marks the main agent.

![Rules label most rows, and the main agent labels the rest](./sd-categorize.png)

**Source:** `sd-categorize.html` (diagram-design skill, default skin, minimal light, doc-inline
preset).

**Illustrates:** [`../specs/import.md`](../specs/import.md), categorizing after commit.
