# Self-hosting Arno

This guide owns installation, model setup, privacy, backups, restore,
updates, security posture, and troubleshooting for a single-user Arno instance; see
[legacy upgrades](../../archive/prototype-v0.5-2026-12/legacy-upgrades.md) for moving a pre-baseline install,
[observability](observability.md) for optional Phoenix tracing, and
[development operations](development-operations.md) for maintainer workflows.

`docker compose up` on an x86-64 Linux host, Docker Desktop, or a virtual private server (VPS) is
the supported deployment path. Native systemd installs, arm64 images, and public-internet hosting
remain out of scope ([`parked.md`](../planning/parked.md)).

---

## Prerequisites

| Requirement | Reason |
|---|---|
| An x86-64 Linux host, Docker Desktop, or a VPS with Docker Compose | The published images target `amd64` |
| About 2 GB of free RAM, plus memory for optional profiles | PostgreSQL, the API, and any optional Phoenix or local models |
| Tailscale on the host and on every client device | Provides private HTTPS access from other devices; a host-only setup needs none |
| Host disk encryption enabled | Protects the database, Docker volumes, and plaintext dumps at rest |
| A password manager and off-machine storage for `RESTIC_PASSWORD` | Losing `RESTIC_PASSWORD` makes every encrypted backup unreadable |

### Enable host disk encryption

Arno does not encrypt the database internally, so the database files, Docker volumes, and
pre-migration dumps rely on host disk encryption. Enable it before recording real transactions:
BitLocker on Windows (`manage-bde -status`), LUKS on Linux (`lsblk -f` shows `crypto_LUKS`), or
FileVault on macOS (`fdesetup status`). A cloud VPS disk-encryption option counts only when the
provider encrypts the block device, and the provider can still read a running VPS (see
[Security and privacy posture](#security-and-privacy-posture)).

---

## Install

### Get the files

Clone the repository onto the host:

```bash
git clone https://github.com/Joy9001/Arno.git
cd Arno
```

Release images publish to `ghcr.io/joy9001/arno:<version>`, which [`compose.yaml`](../../../compose.yaml)
pins through `ARNO_VERSION`. You can also build locally with `docker compose up -d --build`.
The local `sandbox` build downloads pinned LiteParse and OCRia-nano-1 assets for scanned
statements. At runtime, the sandbox runs OCR without internet access. See the
[sandbox dependency licenses](../../../THIRD_PARTY_NOTICES.md#sandbox-image).

On Windows, preserve the `*.sh text eol=lf` rule in `.gitattributes` and avoid CRLF checkouts. The
database init script is a shell script, and CRLF line endings break it.

### Create `.env`

Copy the template and set the required values privately:

```bash
cp .env.example .env
```

Set distinct long random values for at least the following variables:

```dotenv
POSTGRES_PASSWORD=<long random hex>
AGENT_RO_PASSWORD=<long random hex>
RESTIC_PASSWORD=<long random, stored off this machine>
RESTIC_REPOSITORY=/backups/restic
ARNO_OWNER_EMAIL=<your Tailscale login>
# ARNO_PASSPHRASE=<optional; a long random phrase>
```

Generate the two database passwords with `openssl rand -hex 32`. Use hexadecimal rather than
base64 because `/` and `+` break the `DATABASE_URL` URI in `compose.yaml`. `POSTGRES_PASSWORD` sets
the password for `app` (the non-superuser database owner); the `postgres` bootstrap superuser has no
network password and accepts connections over the container's local socket only. Any strong
generator works for `RESTIC_PASSWORD` and the Phoenix secrets. Store `RESTIC_PASSWORD` off this
machine.

Set at least one of `ARNO_OWNER_EMAIL` and `ARNO_PASSPHRASE`; with neither, every protected route
returns `401`. Without Tailscale, set `ARNO_PASSPHRASE` and, over plain `http`,
`ARNO_COOKIE_SECURE=0` to open Arno on the host itself.

Tracing is optional; its secrets and setup live in [observability](observability.md).

Find your tailnet hostname with `tailscale status --json` (read `Self.DNSName`); it looks like
`mini-pc.tail1234.ts.net`.

### Additional instance settings

The following table lists optional runtime variables from [`.env.example`](../../../.env.example)
that control security headers, sessions, background tasks, backups, and UI links.

| Variable | Default | Purpose |
|---|---|---|
| `ARNO_MATCH_KEY` | Unset | Secret key for one-way hashes of third-party account numbers in statement narrations. Set a long random value once; changing it causes older statement lines to stop matching future imports. |
| `ARNO_TRUSTED_HOSTS` | `localhost,127.0.0.1,testserver,*.ts.net` | Comma-separated `Host` header allowlist enforced by `TrustedHostMiddleware`. |
| `ARNO_SESSION_TTL_DAYS` | `30` | Passphrase cookie lifetime in days. |
| `ARNO_OWNER_EMAIL` | Unset | Your Tailscale login. A request whose `Tailscale-User-Login` header equals it (case-insensitive) is the owner, when it comes from loopback or the Docker gateway that delivers published-port traffic. Other containers' requests get `401`. Trustworthy only while `api` stays loopback-only behind `tailscale serve`. Rootless Docker and Podman may present another peer address; use `ARNO_PASSPHRASE` there. |
| `ARNO_PASSPHRASE` | Unset | Optional passphrase that sets a signed `arno_session` cookie. Changing it signs out every device. |
| `ARNO_SANDBOX_SUBNET` | Unset (Compose sets `10.89.250.0/24`) | The `sandbox-net` subnet. Requests from it are refused with `403`, so model-written code cannot borrow the owner header. |
| `ARNO_COOKIE_SECURE` | `1` | Controls the `Secure` attribute on `arno_session`. Set `0` only to sign in over plain `http`. |
| `ARNO_JOBS_ENABLED` | `1` | Runs the minute loop and spawned background tasks in `api`. Set to `0` for read-only processes or tests. |
| `ARNO_NOTIFY_WEBHOOK_URL` | Unset | Posts each new inbox item to this URL. An `api.telegram.org` bot URL (with `chat_id` in the query) receives the form field `text`; any other URL, such as an ntfy topic, receives a plain-text body with a `Title` header. Items carry amounts and merchant names, so use a channel you trust. |
| `ARNO_SANDBOX_URL` | `http://sandbox:8001` | Address of the isolated code sandbox the `run_python` tool posts to. Compose sets it; for `uv run arno serve` on the host, run the sandbox container and point at its published port. |
| `ARNO_ENV_FILE` | `.env` | Environment file read by `api` in Compose. Override only for isolated checks. |
### Start the stack

Pull the published images, start the services, and inspect the API logs:

```bash
docker compose pull api db
docker compose build sandbox
docker compose up -d
docker compose logs -f api
```

First boot applies migrations and warns if neither `ARNO_OWNER_EMAIL` nor `ARNO_PASSPHRASE` is
set. Configure `tailscale serve` (below), then open the `ts.net` address on a tailnet device.

Verify with `curl -s http://127.0.0.1:${ARNO_API_PORT:-8000}/api/health`, which returns database
connectivity and schema version. The API publishes on `127.0.0.1` only, so it is unreachable from
the LAN or public internet.

### Enable HTTPS over Tailscale

Proxy your tailnet HTTPS hostname to the loopback API port on the host:

```bash
tailscale serve --bg ${ARNO_API_PORT:-8000}
tailscale serve status
```

This routes `https://<machine>.<tailnet>.ts.net` to `http://127.0.0.1:8000` and adds your login in
the `Tailscale-User-Login` header, which `ARNO_OWNER_EMAIL` matches. Keep `api` on loopback: the
header is only as trustworthy as the path to it, so never publish the port beyond `127.0.0.1`
or put another proxy in front. Run `docker compose up -d` after changing `.env`.

On Android, open Arno in Chrome and install the PWA; its share target takes UPI screenshots from
GPay or PhonePe.

### Configure ports on a shared host

If `5433`, `8000`, or `6006` is in use, override `ARNO_DB_PORT`, `ARNO_API_PORT`, or
`PHOENIX_UI_PORT` in `.env` and point `tailscale serve --bg` at `${ARNO_API_PORT}`. A second stack
on one host also needs its own `COMPOSE_PROJECT_NAME` (or `-p <name>`), and only one stack per host
can run the `local-llm` profile, which binds loopback port `11434`.

---

## Configure models

Each model role accepts a provider, base URL, API key, and exact model ID. Local Ollama endpoints
use the same code path as cloud APIs. The SDK clients retry transient errors twice. Pin exact,
dated model IDs instead of floating `latest` aliases. Evals have no command-line entry point; see
[development operations](development-operations.md#real-model-journeys-and-evals).

The following table lists every model role and its environment variables.

| Role | Variables | Used for |
|---|---|---|
| Chat | `CHAT_MODEL` and the provider's key variable, or `CHAT_PROVIDER`, `CHAT_BASE_URL`, `CHAT_API_KEY`, `CHAT_MODEL`; plus `LLM_CONTEXT_WINDOW` | Main agent loop (including images, statements, and categorization), scheduled questions, and briefing prose |
| Speech-to-text | `STT_PROVIDER`, `STT_BASE_URL`, `STT_API_KEY`, `STT_MODEL`, `STT_LANGUAGE`, `STT_PAYEE_CONTEXT`, `STT_TIMEOUT_SECONDS` | Voice-note transcription |
| Chat fallback | `CHAT_FALLBACK_PROVIDER`, `CHAT_FALLBACK_BASE_URL`, `CHAT_FALLBACK_API_KEY`, `CHAT_FALLBACK_MODEL`, `CHAT_FALLBACK_CONTEXT_WINDOW` | Optional backup endpoint when the primary chat endpoint fails |

Every model call is logged to the `llm_usage` table, and all roles share a $20 daily cap that
resets at midnight India time. The cap is a runaway brake rather than an invoice limit. Models the
price catalog does not know, including OpenCode-routed models, count as $0 toward it; see
[cost tracking](../specs/cost-tracking.md).

### Cloud chat providers

A provider that PydanticAI knows needs no base URL. Leave `CHAT_BASE_URL` unset and set
`CHAT_MODEL` to a PydanticAI model string, `provider:model`. PydanticAI then picks the native
adapter and endpoint and reads the provider's own key variable; `CHAT_API_KEY` and
`CHAT_PROVIDER` are ignored on this path.

```dotenv
CHAT_MODEL=google:gemini-3.8-flash
GOOGLE_API_KEY=<Gemini API key>
LLM_CONTEXT_WINDOW=1000000
```

| Provider | `CHAT_MODEL` prefix | Key variable |
|---|---|---|
| Google Gemini | `google:` | `GOOGLE_API_KEY` |
| Anthropic | `anthropic:` | `ANTHROPIC_API_KEY` |
| OpenAI | `openai:` (Responses) or `openai-chat:` | `OPENAI_API_KEY` |
| OpenRouter | `openrouter:` | `OPENROUTER_API_KEY` |
| DeepSeek | `deepseek:` | `DEEPSEEK_API_KEY` |

PydanticAI names more providers, but the image carries only the OpenAI, Anthropic, and Google
SDKs. A provider that needs its own SDK, such as Groq, Mistral, Cohere, or xAI, fails with an
install hint; reach it through its OpenAI-compatible base URL instead. The fallback role works the same way through
`CHAT_FALLBACK_MODEL`. A missing key stops the API at startup with the variable it needs. Use
Gemini 3 or later: older Gemini models refuse Google Search alongside Arno's tools.

An endpoint PydanticAI has no name for, such as OpenCode Go or a free OpenAI-compatible tier,
keeps the base-URL setup. `CHAT_PROVIDER` picks the wire format: Chat Completions (`openai`, the
default), `openai-responses`, `openrouter`, `anthropic` for an Anthropic Messages endpoint, or
`ollama`.

```dotenv
CHAT_BASE_URL=https://opencode.ai/inference/go/openai/v1
CHAT_API_KEY=<OpenCode Go key>
CHAT_MODEL=<exact model id>
LLM_CONTEXT_WINDOW=<server context window>
```

Do not use free-tier endpoints for real statements: free tiers often train on or retain prompts.

### Local chat with Ollama

Start the optional `local-llm` profile and pull a model:

```bash
docker compose --profile local-llm up -d
docker compose exec ollama ollama pull qwen3:4b
```

```dotenv
CHAT_PROVIDER=ollama
CHAT_BASE_URL=http://ollama:11434/v1
CHAT_API_KEY=ollama
CHAT_MODEL=qwen3:4b
LLM_CONTEXT_WINDOW=128000
```

`OLLAMA_CONTEXT_LENGTH` (derived from `LLM_CONTEXT_WINDOW` in `compose.yaml`) must match the
context window the server uses, or Ollama truncates long histories silently.

### Speech-to-text

Arno has no bundled speech-to-text server. Point `STT_BASE_URL` at any OpenAI-compatible
transcription endpoint: a cloud API or a server you run yourself.

```dotenv
STT_PROVIDER=openai
STT_BASE_URL=https://api.<provider>.com/v1
STT_API_KEY=<key>
STT_MODEL=<exact model id>
```

- **`STT_LANGUAGE`:** Pins the spoken language (`en` also handles Hinglish in Latin script). Short
  clips often misdetect when unset.
- **`STT_PAYEE_CONTEXT`:** Sends up to 80 active payee names as a recognition hint (`1` by default);
  set `0` with a cloud endpoint to keep payee names local.
- **`STT_TIMEOUT_SECONDS`:** Request timeout (`120` by default).

### Fallback

```dotenv
CHAT_FALLBACK_PROVIDER=ollama
CHAT_FALLBACK_BASE_URL=http://ollama:11434/v1
CHAT_FALLBACK_API_KEY=ollama
CHAT_FALLBACK_MODEL=qwen3:4b
CHAT_FALLBACK_CONTEXT_WINDOW=128000
```

`CHAT_FALLBACK_CONTEXT_WINDOW` must match the backup server's real window. If a thread exceeds that
window, Arno refuses the fallback request rather than silently truncating history. Replies written
by the fallback display a badge.

---

## What leaves the host

Choosing a local model for any role keeps that role's traffic on the host. The following table
summarizes what leaves the host for each configured role or service.

| Role or service | Data sent | When |
|---|---|---|
| Chat | Thread history and tool returns (query rows, projection results, and `run_python` output, which include balances, account names, and payees) | Every chat turn or scheduled question |
| Web search | A search query goes to the model provider when native search is supported, otherwise to the engines DDGS selects. The prompt forbids personal details in a query | Only when the agent searches |
| Web fetch | The requested URL goes to the model provider when native fetch is supported, otherwise the API requests it directly from the target website | Only when the agent fetches a page |
| Code sandbox | Nothing: the `sandbox` container has no internet route | |
| Vision | Receipt or UPI photo, or scanned statement pages when OCR fails or the agent requests vision | Each photo or fallback statement page |
| Speech-to-text | Recorded audio and, when `STT_PAYEE_CONTEXT=1`, active payee names | Each voice note |
| Backups and webhook | Encrypted restic archive; inbox items, when `ARNO_NOTIFY_WEBHOOK_URL` is set | Scheduled backup; on notification |
| Never sent | Statement passwords, API keys, session tokens, full account or card numbers from statements | |

Arno collects no analytics, and Phoenix traces (when enabled) stay on the host. Provider retention
and training terms change, so verify them before sending real financial data to any provider, and
never use Gemini's unpaid tier for any role (it trains on prompts with human review).

---

## Backups, restore, and updates

### Backups

The `api` service runs the backup. The minute loop checks at 03:00 each day and runs a backup when
the last success is missing or at least 22 hours old. It streams `pg_dump --no-owner
--format=custom`, connecting as `app`, into `restic backup --stdin` (tagged `arno`, stored as
`/fin_agent.dump`), then prunes with `restic forget --keep-daily 7 --keep-weekly 4 --prune`. Each
run writes a `backup_runs` row.

The dump filename (`fin_agent.dump`) predates the Arno rename and stays unchanged so older archives
restore cleanly. The `backup` database role is a retired leftover with no login and no grants.

**Important:** Store `RESTIC_PASSWORD` off this machine (for example, in a password manager). Losing
it makes every off-site backup permanently unreadable.

The default `/backups/restic` target writes to the local `backup-data` Docker volume, which is not
off-site. Configure Google Drive through rclone or S3-compatible storage (such as Cloudflare R2, AWS
S3, or Backblaze B2) using environment variables alone. Check attempts in `docker compose logs api`
or **Settings > Backups**. If no backup succeeds for 48 hours, Arno creates an inbox alert (and
posts it to the webhook, when one is set).

#### Off-site storage on Google Drive

Google Drive is the recommended off-site target:

```dotenv
RESTIC_REPOSITORY=rclone:gdrive:arno-backups
RCLONE_CONFIG_GDRIVE_TYPE=drive
RCLONE_CONFIG_GDRIVE_SCOPE=drive.file
RCLONE_CONFIG_GDRIVE_CLIENT_ID=<client id>
RCLONE_CONFIG_GDRIVE_CLIENT_SECRET=<client secret>
RCLONE_CONFIG_GDRIVE_TOKEN='{"access_token":"...","token_type":"Bearer","refresh_token":"...","expiry":"..."}'
```

Create your own Google OAuth **Desktop app** client rather than relying on rclone's shared client
ID, which is heavily rate-limited:

1. In the Google Cloud console, create a project and enable the **Google Drive API**.
2. Set the OAuth consent screen publishing status to **In production** (apps in **Testing** expire
   refresh tokens after 7 days; the `drive.file` scope requires no verification).
3. Create a **Desktop app** OAuth client and record its client ID and secret in your recovery kit.
4. On a machine with a browser, install rclone (`scoop install rclone`,
   `winget install Rclone.Rclone`, or [rclone.org/install](https://rclone.org/install/)) and run:

   ```bash
   BLOB=$(printf '{"client_id":"%s","client_secret":"%s","scope":"drive.file"}' "$CLIENT_ID" "$CLIENT_SECRET" | base64 -w0)
   rclone authorize "drive" "$BLOB"
   ```

5. Sign in and copy the resulting JSON token into `RCLONE_CONFIG_GDRIVE_TOKEN` inside single
   quotes. (Host rclone 1.75 prints a base64 blob between arrows; decode it and extract the `token`
   object.)

Because `drive.file` restricts access to files created by that OAuth client, keep the client ID and
secret in your off-machine recovery kit. If the OAuth client is lost, download the backup folder
from Google Drive manually and restore locally with `RESTIC_PASSWORD`.

#### Off-site storage on Cloudflare R2 or S3

Create an API token scoped to **Object Read & Write** on one bucket, then set
`RESTIC_REPOSITORY=s3:https://<account-id>.r2.cloudflarestorage.com/<bucket>`,
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_DEFAULT_REGION=auto`.

Other rclone backends work through `RCLONE_CONFIG_<NAME>_*` variables. SFTP is not supported
because the `api` image includes no SSH client.

#### Switch or test repositories

The backup task initializes a new repository with `restic init`. After changing `RESTIC_REPOSITORY`
or credentials, recreate `api` with `docker compose up -d api` and list snapshots with
`docker compose exec api restic snapshots`. The next backup runs within a day. Use
`restic copy --from-repo <old repository>` to carry older snapshots across.

### Restore drill on a fresh host

This procedure recovers the ledger given only the restic repository and `RESTIC_PASSWORD`:

```bash
# 1. On a fresh host with the repo and .env configured, start only PostgreSQL.
docker compose up -d db

# 2. Restore and verify in one command. Pass --user root only when reading the
#    root-owned default local backup volume; off-site repositories do not need it.
docker compose run --rm --no-deps --user root api arno restore

# 3. Start the rest of the stack.
docker compose up -d
```

`arno restore` creates `arno` if missing, refuses to overwrite a database that already has tables,
checks that the snapshot holds `/fin_agent.dump` (or `/tmp/fin_agent.dump` in older snapshots), and
pipes `restic dump` into `pg_restore --no-owner`. It then restores grants and checks that the
required tables exist, a schema version is recorded, and every movement has legs, exiting nonzero
on any mismatch.

The restore runs as `app` (never `SUPERUSER`), recreates `agent_ro` as a login role and `backup` as
`NOLOGIN` so older dumps' grants apply, and restores table grants from the dump. A dump without
table grants still restores, but `agent_ro` stays unprivileged for `run_query` until a newer backup
replaces it. The command takes `--target` (defaults to `DATABASE_URL`), `--repository` (defaults to
`RESTIC_REPOSITORY`), `--snapshot` (defaults to `latest`), and `--force`, which drops and recreates a
populated target database.

### Pre-migration dump

Before applying pending migrations to a nonempty database, `api` writes a plaintext `pg_dump` to
`/app/pre-migration` (`pre-migration-data` volume). Copy it out with:

```bash
docker compose cp api:/app/pre-migration/. ./pre-migration/
```

Treat pre-migration dumps as sensitive plaintext: they hold your whole ledger, chat history, and
attachments, and are not encrypted like restic archives. They are a rollback aid, not a backup replacement.

### Update Arno

Arno never checks for updates itself. To hear about a release, watch the GitHub repository with
**Watch → Custom → Releases**, or add `https://github.com/Joy9001/Arno/releases.atom` to a feed
reader. Each release's notes list upgrade steps beyond the ones below.

Verify a recent off-site backup exists, run `git pull` (the `sandbox` image builds from the
checkout), update `ARNO_VERSION` in `.env` if you pin it, and run:

```bash
docker compose pull api db
docker compose build sandbox
docker compose up -d --remove-orphans
```

The API writes a pre-migration dump before applying pending migrations transactionally. If an update
fails, restore the pre-migration dump or latest restic snapshot.

- **Pre-baseline installs:** Follow [legacy upgrades](../../archive/prototype-v0.5-2026-12/legacy-upgrades.md) before applying routine
  updates.

### PostgreSQL major upgrade

Never start a new PostgreSQL major version against an existing `db-data` volume. Dump and restore
into a fresh volume instead. `arno restore` reads from restic, so first load the manual dump into
the repository under the name it expects:

```bash
# 1. Dump the ledger from the running old server and store it in restic.
docker compose exec -T db pg_dump -U postgres --no-owner --format=custom arno \
  | docker compose exec -T api restic backup --stdin --stdin-filename fin_agent.dump \
      --tag arno --host arno
docker compose down

# 2. Rename or back up the old db-data volume so Compose creates a fresh volume,
#    then update the `db` image tag in compose.yaml to the new major version.
# 3. Start only the empty new database.
docker compose up -d db

# 4. Restore and verify through the standard restore command.
docker compose run --rm --no-deps --user root api arno restore

# 5. Start the stack and verify /api/health.
docker compose up -d
```

Keep the old volume until the upgraded instance answers real questions cleanly. If you enabled
Phoenix, its traces live in the separate `phoenix-data` volume, which a ledger restore does not
touch.

---

## Security and privacy posture

- **Network:** The API binds to `127.0.0.1` only; `tailscale serve` supplies the sole HTTPS path.
  No port forwarding, public DNS, or CORS is required.
- **Authentication:** The Tailscale login header matched to `ARNO_OWNER_EMAIL`, or a passphrase
  that sets a signed `HttpOnly; Secure; SameSite=Strict` cookie. Requests from the sandbox subnet
  and cross-site requests are refused. Erase-everything asks for its typed phrase.
- **HTTP headers:** Strict Content Security Policy (`default-src 'self'; script-src 'self';
  style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; base-uri 'self';
  form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, and `TrustedHostMiddleware`.
- **Uploads:** 25 MB maximum size on statements, photos, and audio.
- **Database roles:** `postgres` (local socket only, no password), `app` (owner, not superuser),
  `agent_ro` (read-only, 2-second timeout, no secrets, attachments, undo, or usage), and `backup`
  (a leftover with no login and no grants). The daily dump connects as `app`; see
  [data and engine](../specs/data-and-engine.md#database-roles).
- **Logs and traces:** Standard Python/Uvicorn stdout stays on the host (10 MB × 3 files per
  service). Phoenix traces (when enabled) include prompts, replies, and tool returns and stay
  loopback-only.
- **Not defended:** A cloud VPS provider inspecting a running host or a live host compromise.
  In-database encryption remains parked with VPS hosting as its trigger
  ([`parked.md`](../planning/parked.md#encryption-inside-the-database)).

---

## Observability

Tracing is off by default and runs through the opt-in `obs` profile (stock Phoenix). Setup, secrets,
and environment variables live in [observability](observability.md); the `llm_usage` table, not
Phoenix, is the source of truth for cost ([cost tracking](../specs/cost-tracking.md)).

---

## Troubleshooting

| Symptom | Check |
|---|---|
| `/api/health` reports the database unreachable | Run `docker compose ps` and `docker compose logs db`; `api` waits for `pg_isready`. |
| Every request returns `401` | Set `ARNO_OWNER_EMAIL` or `ARNO_PASSPHRASE` in `.env` and recreate `api`. Through Tailscale, check that the login matches `ARNO_OWNER_EMAIL`. |
| Backups stopped | Check **Settings > Backups**, `docker compose logs api`, and `docker compose exec api restic snapshots`. |
| `arno restore` refuses | The target database has tables. Use a fresh database, or pass `--force` to replace it. |
| Chat stops with "Paused at the daily spend limit" | The shared $20 daily cap is reached. It resets at midnight India time. |

### Host CLI reference

Administrative commands run on the host or inside the `api` container (`docker compose exec api
arno <command>`), never over HTTP: `migrate` (pre-migration dump, then pending migrations), `serve`,
`export` (`json`, `csv`, or `sql`), `restore`, and `demo seed`. Run `arno --help` for options.
