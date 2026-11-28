# Legacy upgrades

This guide owns the one-time procedure for moving an older installation to the baseline schema.
Earlier procedures (the Fin-Agent rename, the pre-0.3.0 superuser role, and passkey sign-in) are
retired and live in git history. For routine version updates and PostgreSQL major upgrades, see
[self-hosting](self-hosting.md#update-arno).

---

## Move to the baseline schema

The ledger tables changed shape: pgledger is gone, and movements now carry their legs directly.
Because Arno is a single-user app whose data you can recreate from your statements, there is no
in-place upgrade. Every install that ran migrations 1-50 (any release before the baseline schema)
moves to a fresh database instead.

On boot, `api` and `arno migrate` refuse such a database and print:

```text
This database uses the pre-baseline schema (migrations 1–50). Follow
docs/arno/operations/legacy-upgrades.md to move it to a fresh database.
```

Run every command below from the repository checkout containing `compose.yaml`.

### 1. Back up the old database

```bash
docker compose exec -T db pg_dump -U postgres --format=custom arno > arno-pre-baseline.dump
```

The `-T` flag keeps the terminal from corrupting the binary stream. The daily restic backup is a
second copy; see [backups](self-hosting.md#backups). Keep both until the new database answers real
questions.

### 2. Know what does not carry over

The new database starts empty. You re-add your accounts and re-upload your statements. Learned
category rules re-learn as you import. Chat history and undo history are not migrated. The dump
stays as the record of the old data.

### 3. Stop `api` and recreate the database

```bash
docker compose stop api
docker compose exec db psql -U postgres -d postgres   -c "DROP DATABASE arno WITH (FORCE)" -c "CREATE DATABASE arno OWNER app"
```

`psql` connects as `postgres` over the container's local socket without a password. The `app` role
and its password are untouched.

### 4. Update and start `api`

Run `git pull`, and set `ARNO_VERSION` in `.env` to the new release if you pin it. Pulling the image
alone is not enough: `compose.yaml` changed, and the new `sandbox` service builds from the checkout.
Then pull and build:

```bash
docker compose pull api db
docker compose build sandbox
```

If `RESTIC_REPOSITORY` is the default `/backups/restic`, give the old backup volume to the `api` user
once:

```bash
docker compose run --rm --no-deps --user root --entrypoint sh api -c "chown -R 10001:10001 /backups"
```

Start the stack. `--remove-orphans` removes the old `backup` and `whisper` containers:

```bash
docker compose up -d --remove-orphans
docker compose logs api
```

`api` migrates the empty database on boot (`ARNO_AUTO_MIGRATE` defaults to on) and logs
`applied migrations [1, 2]`. Check `curl -s http://127.0.0.1:${ARNO_API_PORT:-8000}/api/health`.

### 5. Re-add accounts and re-upload statements

Add your accounts in the app, then upload each statement again. The first imports re-teach the
categorizer.
