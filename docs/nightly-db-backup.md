# Nightly database backup

The operations host runs the backup at 00:43 UTC with low CPU priority and a local lock. PostgreSQL 17 exports a repeatable-read snapshot for the custom archive and six reference row counts. The dump includes the full database, including application data, auth, storage metadata and cron. The snapshot counts form a one-line manifest inside the age stream, followed by the binary pg_dump archive. The dump streams directly into age. Only ciphertext is staged on disk. The S3 key lives in the host's restricted environment file. The backup script uses only the age recipient. The private identity belongs in the owner's secret storage and an off-host recovery copy.

The host stores encrypted archives under `db-backups/` in the R2 photos bucket. Names combine the UTC date and a random suffix. The job checks a fresh download against the uploaded size and SHA-256 before pruning. It keeps one archive for each of the latest 14 successful UTC backup dates. The application media store rejects the backup namespace. Cloudflare's public-domain settings require separate dashboard verification. This bucket uses the app's existing R2 key and has no backup object lock. Anyone with that key can delete every backup. A separate locked bucket and separate credentials wait on the owner. The available bucket and credential management calls returned HTTP 403 (Cloudflare 10000 and 9109).

## Run and inspect

Install the reviewed scripts on a persistent path with Node, PostgreSQL 17 tools, age and `@aws-sdk/client-s3` at the repository lockfile version. The wrapper receives a mode-0600 environment file containing `SUPABASE_DB_URL`, `DB_BACKUP_AGE_RECIPIENT` and the existing R2 configuration. The cron entry runs `run-nightly-db-backup.sh` with the absolute environment-file path under `CRON_TZ=UTC`. The same command is used for a manual run. A second hourly cron entry passes `check` after the environment-file path. It alerts when no nonempty archive is newer than 26 hours. Lock contention also triggers the alert. An off-host dead-man check is separate.

The private host log records the archive key, encrypted size and checksum. The host keeps 30 days of daily logs. At backup startup, the wrapper removes stale plaintext scratch files left by older versions. Failures record the phase and a safe local error or exit status, then go to the system journal and open or update the repository's **Nightly database backup failed** issue with a timestamp and generic diagnosis. Check the host log locally. Keep row counts, account data, restore SQL and credentials in private evidence only. The cron environment gets the public age recipient and excludes the private identity.

Set `DB_BACKUP_DUMP_TIMEOUT_SECONDS`, `DB_BACKUP_ENCRYPT_TIMEOUT_SECONDS` or `DB_BACKUP_TRANSFER_TIMEOUT_SECONDS` in the private cron environment to change the defaults of 300, 300 and 90 seconds. Copy verification failure removes only the newly uploaded key before reporting an error. Pruning starts after a successful full read-back.

## Restore rehearsal

1. From a private directory, run `node --env-file=ENV scripts/db-backup.mjs download KEY recovered.pgdump.age`. This verifies encrypted size and SHA-256. Retrieve the age identity from the owner's recovery copy.
2. Pipe `age --decrypt -i IDENTITY recovered.pgdump.age` into the disposable restore command below. Use a fresh container with networking disabled. The restore harness disables cron execution, retains SQL ownership and grants, and fails on any restore error.
3. Compare the two JSON rows in the private output. The first comes from the restored database and the second contains the format version and the dump-time counts.

```bash
umask 077
set -o pipefail
age --decrypt -i IDENTITY recovered.pgdump.age |
  podman run --rm -i --network none --user 100:101 --entrypoint /bin/sh \
    docker.io/supabase/postgres@sha256:27eab298e4a1f4dd75be033a88d047f29e611a4232d8bdae42e1a5d87557cc76 \
    -c "$(cat tests/ops/restore-db-backup-container.sh)" \
  > restore-counts.private.jsonl 2> restore-errors.private.log
jq -es 'length == 2 and .[1].format == 1 and .[0] == .[1].counts' restore-counts.private.jsonl
```

The restore harness precreates the current managed role names for a disposable database. Review those roles and extension versions before restoring a later archive. Managed project configuration, extension encryption keys and R2 photo bytes require their own recovery procedures.
