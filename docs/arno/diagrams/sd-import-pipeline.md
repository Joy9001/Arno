# The main agent drives every import through code checks

**What it shows:** How a statement becomes ledger rows. An Imports-page upload opens an import
record at once; a chat file opens one only when the agent calls `import_statement` on it. The user message shows only a compact file chip. The main agent inspects the
file with `import_statement`: if locked, it returns an Unlock card in the assistant reply that
auto-continues chat once unlocked; for digital PDFs, CSVs, and spreadsheets, it inspects and parses
the file with `run_python` and submits a script; for photos and scanned PDFs, it reads the returned
page images directly. Deterministic checks gate every submission, returning failures directly to the
main agent to fix. Passing rows move to the assistant-side review card, and your commit writes the
ledger and auto-continues chat to categorize.

**Diagram type:** Flowchart. No semantic pattern matched.

**What the budget forced out:** File sniffing, ZIP unwrapping, and account/opening resolution are in
[`../specs/import.md`](../specs/import.md). 5 nodes, 5 arrows; the accent marks the main agent.

![The main agent drives every import through code checks](./sd-import-pipeline.png)

**Source:** `sd-import-pipeline.html` (diagram-design skill, default skin, minimal light,
doc-inline preset).

**Illustrates:** [`../architecture.md`](../architecture.md), step 5.
