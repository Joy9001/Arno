# Development operations

This guide owns the maintainer deployment file map, local development workflow, verification
commands, triage, and release checklist; use [self-hosting](self-hosting.md) for host installation,
backups, restore, and updates, [observability](observability.md) for optional Phoenix tracing,
and [`AGENTS.md`](../../../AGENTS.md) for contributor rules.

Run all commands from the repository root. Shell examples use POSIX syntax; on Windows PowerShell,
translate environment assignments and use `curl.exe` instead of the `curl` alias. Never target an
owner database with scratch or test commands.

---

## Deployment files

The following table maps the files that define Arno's Docker Compose build, runtime, and CI/CD
pipelines.

| File | Responsibility |
|---|---|
| [`compose.yaml`](../../../compose.yaml) | Default stack (`db`, `api`, and the isolated `sandbox` on the internal `sandbox-net`), optional `local-llm` and `obs` (stock Phoenix) profiles, volumes, health checks, and loopback ports |
| [`Dockerfile`](../../../Dockerfile) | Builds the static web bundle and Python 3.14 API runtime (including PostgreSQL 18 clients, `restic`, and `rclone`, which `api` uses for backups) |
| [`deploy/`](../../../deploy/) | Database role provisioning (`app-role.sh`) |
| [`.env.example`](../../../.env.example) | Configuration template; actual `.env` files stay local and gitignored |
| [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml) | Two jobs, `python` (lint, types, tests, audit, Compose validation) and `web` (lint, audit, build) |
| [`.github/workflows/release.yml`](../../../.github/workflows/release.yml) | Tag-triggered image builds, image runtime checks, and GitHub Release publication |

The default stack binds `db` (`5433`) and `api` (`8000`) to loopback only, and the `obs` profile
binds `phoenix` (`6006`) the same way. `sandbox` publishes no port: it runs model-written Python on
an internal network with no internet or database route, and only `api` reaches it. `api` runs the
daily backup and mounts `backup-data`. Named volumes (`db-data`, `backup-data`,
`pre-migration-data`, `ollama-data`, and `phoenix-data`) hold persistent state; never
run `docker compose down -v` against an instance whose data matters. See
[install](self-hosting.md#install) for host setup and ports.

---

## Local development and verification

Arno uses Python 3.14 via `uv` and Node 24 with pnpm 11. Install dependencies, install Git hooks,
and start the development PostgreSQL container:

```bash
uv sync --dev
pnpm --dir web install --frozen-lockfile
uv tool install pre-commit && pre-commit install
docker compose up -d db
```

Create a dedicated scratch test database once (`tests/conftest.py` refuses any database name not
ending in `_test` and blocks non-loopback sockets and model calls):

```bash
docker compose exec db createdb -U app -O app arno_test
export DATABASE_URL='postgresql://app:YOUR_PASSWORD@127.0.0.1:5433/arno_test'
export AGENT_RO_PASSWORD='YOUR_AGENT_RO_PASSWORD'
```

Run the host API (`uv run arno migrate && uv run arno serve`) alongside Vite (`pnpm --dir web dev`,
which proxies `/api`). Build the static bundle that `api` serves with `pnpm --dir web build`.

Scale verification to the changed area as [`AGENTS.md`](../../../AGENTS.md) lists in "Checks before
you finish", and see [type checking](typing.md) for Pyrefly policy. CI overrides the local `-n 4`
with `-n auto` on its two-core runners. Validate Compose changes with
`docker compose --env-file .env.example config -q`.

For vulnerability audits (which require network access), run the same commands as CI and delete the
temporary file afterwards:

```bash
uv export --frozen --no-emit-project --format requirements-txt -q > requirements-audit.txt
uv run pip-audit --strict --disable-pip -r requirements-audit.txt
rm requirements-audit.txt
pnpm --dir web audit --audit-level high
```

### Real-model journeys and evals

- **HTTP end-to-end driver:** Exercise live API journeys on a scratch `_test` database using
  [`tests/e2e/README.md`](../../../tests/e2e/README.md).
- **Agent evals:** Evals have no command-line entry point. Call `evals.runner.run_eval` from Python;
  it spends money and requires an explicit request. See [`evals/README.md`](../../../evals/README.md).

---

## Deliver a change

1. Read the owning specification in `docs/arno/` and update code, tests, and docs together. Add a
   new numbered SQL file in `src/arno/db/migrations/` for schema changes; never edit an applied
   migration. Grant `agent_ro` access only to ledger-side tables and views.
2. Run the verification suite for the affected area. For Dockerfile or Compose edits, also build
   and exercise the stack in a separate Compose project with scratch volumes and non-colliding
   ports ([shared-host ports](self-hosting.md#configure-ports-on-a-shared-host)).
3. Deploy the change. Source commits do not update running containers: rebuild locally with
   `docker compose up -d --build <service>` (rebuilding `api` also rebuilds the web bundle), or
   deploy a tagged release via [update Arno](self-hosting.md#update-arno). After editing `.env`,
   recreate affected containers with `docker compose up -d <service>`; `restart` keeps the old
   environment.
4. Check `docker compose ps`, logs, `/api/health`, and the affected user journey. Health verifies
   database reachability and schema version only—not backups, model access, or trace export.

Confirm a restorable off-site backup exists before deploying migrations. Downgrading an image does
not reverse a migrated schema; recover from a pre-migration dump or restic snapshot via
[backups, restore, and updates](self-hosting.md#backups-restore-and-updates).

---

## Routine operational checks

Run these checks periodically on a live host with the target Compose project selected:

```bash
docker compose ps
docker compose logs --tail=100 api
curl -fsS http://127.0.0.1:${ARNO_API_PORT:-8000}/api/health
docker compose exec api restic snapshots
```

Verify free disk space and the latest off-site snapshot age. If you enabled tracing, also check
trace delivery in Phoenix ([find a trace](observability.md#find-a-trace)). Listing snapshots is not
a restore test; run the [restore drill](self-hosting.md#restore-drill-on-a-fresh-host) periodically on an isolated target.

---

## Triage

The following table lists first checks for common operational failures.

| Symptom | First checks |
|---|---|
| API unhealthy or unreachable | Check `docker compose ps`, `api` and `db` logs, and local `/api/health`. If local health works but a device fails, check `tailscale serve status` and that `ARNO_OWNER_EMAIL` matches your Tailscale login. |
| Backup missing or stale | Check `api` logs, disk space, and repository credentials. After changing repositories, see [switch or test repositories](self-hosting.md#switch-or-test-repositories). |
| Phoenix restart loop or missing traces | Tracing is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set and the `obs` profile runs. Check `phoenix` and `api` logs, required Phoenix secrets, and `OTEL_SDK_DISABLED`. |
| Image build cannot reach a registry | Check builder DNS, proxy, VPN, and network connectivity before changing Dockerfiles. |
| Migration or startup fails | Preserve logs and backups, inspect the failed migration and `/app/pre-migration` dump, and test recovery on an isolated target first. |
| "Pre-baseline schema" refusal on boot | Follow [move to the baseline schema](../../archive/prototype-v0.5-2026-12/legacy-upgrades.md#move-to-the-baseline-schema). |

---

## Release mechanics

[`AGENTS.md`](../../../AGENTS.md) owns the release contract and the notes format. Facts it omits:

1. **Version mirrors.** Besides the files `tests/test_release.py` enforces (`pyproject.toml`,
   `compose.yaml`, `web/package.json`, `src/arno/__init__.py`, `.env.example`), bump `uv.lock` and
   the version badge in [`README.md`](../../../README.md) by hand.
2. **Pre-tag.** Confirm CI is green on the release commit and run
   `uv run pytest tests/test_release.py -q -n 0`. If you change the pinned Phoenix image, update its
   digest in `compose.yaml` and check tracing with the `obs` profile.
3. **Tag and push.** `git tag vX.Y.Z`, then `git push origin main vX.Y.Z`. Never move a published
   tag.
4. **Workflow.** A `v*` tag triggers [`release.yml`](../../../.github/workflows/release.yml):
   `images` (verifies the tag against `pyproject.toml`, pushes `ghcr.io/joy9001/arno`), `contracts`
   (runs `tests/test_image_runtime.py` against the pushed image), and `publish` (creates the GitHub
   Release if none exists, with a `--generate-notes` fallback that lists no PRs here). Replace its
   notes with `gh release edit`. Publishing images does not update running hosts; follow
   [update Arno](self-hosting.md#update-arno).
