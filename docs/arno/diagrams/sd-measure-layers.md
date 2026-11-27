# Three layers measure the agent

**What it shows:** When each layer runs, what runs, and where its results go. Every commit runs tests
with model requests blocked. A change to the model, instructions, or tools runs agent evals with a real
model, which fill the scorecard. Failed eval
transcripts are written to `evals/results`. Traces are optional: the agent exports spans to Phoenix only
when the Compose `obs` profile runs.

**Diagram type:** Architecture. No semantic pattern matched.

**What the budget forced out:** The eval categories, the graders, and the parts that stay in Postgres
are left out; the step 9 text covers them. 9 nodes, 6 arrows; the accent marks the agent evals.

![Three layers measure the agent](./sd-measure-layers.png)

**Source:** `sd-measure-layers.html` (diagram-design skill, default skin, minimal light, doc-inline
preset).

**Illustrates:** [`../architecture.md`](../architecture.md), step 9.
