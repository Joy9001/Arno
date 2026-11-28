# Outside text reaches the agent, but wide writes need you

**What it shows:** The three trust zones and what crosses them. Strangers' text enters through a vision
call with no write or ledger tools, or through statement rows, and lands in the ledger as typed
rows. The agent reads it back as data. Every write passes the gate: everyday writes go through
with undo, and wide writes wait for your tap. Data goes to the LLM
endpoints you chose, and no other route leads out.

**Sign-in boundary (not drawn):** `api` trusts the `Tailscale-User-Login` header only from loopback
or the Docker gateway, the path `tailscale serve` takes to the published port, so other
containers can't borrow it. The `sandbox` shares `sandbox-net` with `api`, so `api` refuses every
request from that subnet (`ARNO_SANDBOX_SUBNET`), and refuses cross-site requests, so neither
model-written code nor a hostile page can borrow the header.

**Diagram type:** Architecture, using the secure paved road pattern.

**What the budget forced out:** A photo going straight into the thread, voice notes, encrypted
backups, the optional notification webhook, and statement passwords are left out; the step 7 text
covers them. 7 nodes, 3 zones, 10 paths; the accent marks the gate and your tap, the one privileged
moment.

![Outside text reaches the agent, but wide writes need you](./sd-trust-boundaries.png)

**Source:** `sd-trust-boundaries.html` (diagram-design skill, default skin, minimal light, doc-inline
preset).

**Illustrates:** [`../architecture.md`](../architecture.md), step 7.
