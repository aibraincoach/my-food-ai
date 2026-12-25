# Tests

`npm test` runs every top-level test file, including SQL, HTTP, worker and scripted-model integration tests, serially with TypeScript loading. It refuses non-loopback backend/provider URLs and requires an explicitly disposable stack. It never loads `.env.local` or grants permission to hold the production worker lease. Do not point the integration suite at production.

## Local disposable stack

Requires Node 24 (the live app's version; the test script stops on any other), PostgreSQL 17 CLI tools, `psql`, Podman and the project dependencies. Set `PG_BIN` if PostgreSQL binaries live somewhere other than `/usr/pgsql-17/bin`.

1. Run `npm run test:stack`. It creates a new database under ignored `uploads/test-stack`, two local GoTrue users, GoTrue/PostgREST containers, a local Storage HTTP adapter and scripted Meta/USDA providers. It writes private local settings to ignored `.env.test.local`; it refuses to overwrite an existing test environment or data directory.
2. Build the app with the test environment loaded before Next starts: `npm run test:app -- build`.
3. Start it in another terminal: `npm run test:app -- start`.
4. Run `npm test`. It refuses to start test files until `APP_URL/api/health` returns HTTP 2xx (default wait 90s, override with `TEST_APP_HEALTH_WAIT_SEC`). If the app never becomes healthy, fix the build/start failure instead of letting HTTP tests time out.
5. Stop that app, then run `npm run test:stack -- down`. Database files and private local credentials remain available for inspection; they are not silently deleted. Use a fresh `TEST_STACK_DIR` and `TEST_ENV_FILE` for a fresh stack.

`TEST_PORT_BASE` changes the default app port 60260 and backend ports +5 through +8; `TEST_PG_PORT` changes 55449. The app launcher reads the matching port from APP_URL. `TEST_ENV_FILE` selects another test environment for both the stack setup and test runner. Environment files, JWT keys, local account passwords and storage objects must remain ignored.

On deployed main, the SQL schema applies the repository's migrations except managed scheduler operations (`0024_worker_wake.sql` and `0098_hourly_model_call_retention.sql`). Pending #588 also excludes activation-only0055 from bootstrap; its rollout and rollback tests drive activation explicitly. A no-op `cron.schedule` stands in for the managed scheduler so tests cannot wake external services. PostgreSQL, Auth, PostgREST, RLS and application routes execute for real; Storage is a local HTTP/metadata fixture and Meta/USDA answers are scripted. These tests verify behavior and transport contracts, not provider availability, food accuracy, physical cameras, managed cron delivery or production latency. The adapter includes prefix ownership checks, signed upload capabilities and directory listings required by cleanup tests.

`tests/fixtures/local-providers.mjs` redirects only the USDA endpoint to the loopback fixture while retaining the real FDC client/parser code. It refuses activation outside the disposable environment. Barcode fixture results are deliberately named scripted products and are not observations from live USDA. Test doubles for component effects import the actual data helpers and model response/abort races explicitly.

Fresh PostgreSQL stacks use UTF-8 even with the C locale. SQL_ASCII counts UTF-8
bytes as characters and cannot exercise Japanese handle redaction correctly.
PostgreSQL-only templates must also use UTF-8; preserve incompatible old templates
and create a fresh one rather than changing their encoding in place.

Six existing optional integration cases retain their opt-in or fixed-port gates (servings, food/label HTTP routes, drink edits/HTTP, and leftovers emergency pause). No new skips are used to make the default integration run pass. `npm run test:db` selects the database gate with the same disposable environment checks.

### Real pg_cron retention check

The stock stack has a no-op scheduler and cannot exercise cron.job or cron.alter_job.
The hourly retention regression lives outside tests/db, so npm run test:db does not
select it. Run it separately against a disposable loopback PostgreSQL database
with the real pg_cron extension installed, cron.launch_active_jobs=off configured
at server startup, and an apply role with existing EXECUTE on cron.alter_job.
The capacity case requires a blank database with no application tables or retention functions:

    MFA_TEST_DISPOSABLE=1 SUPABASE_DB_URL=<disposable-loopback-url> \
      node --test --test-concurrency=1 tests/pg-cron/hourly-trace-retention.test.mjs

It tests the schedule-only change, unchanged batch guard, exact restore and the
missing, duplicated, edited and paused job refusals. It rolls back its test data.
A no-op cron stub cannot establish that proof. Manual migration replays without
real pg_cron must exclude 0098, just as the stock stack does.

### Capture translation acceptance

The capture browser scripts use CAPTURE_CHECK_OUT, APP_URL, ONLY_ENGINE,
MFA_PLAYWRIGHT_MODULE, and, for Chromium, TEST_CHROMIUM_EXECUTABLE. The food
flow also needs the loopback LOCAL_MODEL_FIXTURE URL. Use the normal service
worker and the scripted local providers described above. Set TEST_OFF_FIXTURE_MISS=1\non the local app for the unknown-barcode case; Open Food Facts then returns a\nscripted 404 without contacting that service.

Create a fresh account for each independent group of checks. Reusing one account
across many camera runs can hit the real hourly cap. Reusing one image after
changing a scripted identify reply can correctly reuse the app's cached result.
Use a distinct synthetic drink image and a new unknown barcode for each label
case; the flow script does this automatically.

    CAPTURE_CHECK_OUT=/tmp/capture-check node --env-file=.env.test.local \
      tests/fixtures/capture-acceptance.mjs setup

The helper requires loopback app, Auth and database URLs and
MFA_TEST_DISPOSABLE=1. It creates one synthetic account, a ready meal and a
scripted model comment, plus a known EAN image. Its private output directory must
be outside the checkout: the temporary session and fixture password are mode
600, and are never printed. Run the selected tests/browser/capture-*.mjs
script with the same output directory. The retry script additionally
needs a local HTTP fault proxy that refuses PUT /api/posts with a known
message_code until explicitly released; do not replace the real transport with
a browser route mock.

Always clean up before starting the next independent group:

    CAPTURE_CHECK_OUT=/tmp/capture-check node --env-file=.env.test.local \
      tests/fixtures/capture-acceptance.mjs cleanup

Cleanup signs out the fixture's own session, removes its rows and media, verifies
zero accounts, sessions, meals, drafts, jobs, comments and storage objects, then
deletes temporary session files and redacts the fixture password. Keep failure
receipts and screenshots. The first-hint script saves the failing page before
closing its context. Playwright WebKit and synthetic camera/microphone streams
do not prove Safari or real-device behavior.

For email-confirmation coverage, start a separate disposable stack with
`MFA_STACK_CONFIRM=1` and fresh `TEST_STACK_DIR`, `TEST_ENV_FILE`,
`TEST_PG_PORT` and `TEST_PORT_BASE`. This turns auto-confirm off and adds
Mailpit v1.29.2, with SMTP on base+9 and its API on base+10, both bound to
127.0.0.1. The confirmation test app uses `localhost` consistently (including its email
redirect) so Next’s loopback URL normalization cannot switch the cookie host.
The generated private env includes `TEST_MAILPIT_URL`. The default
stack keeps auto-confirm on. Confirmation mail stays inside this local stack;
no production email or Auth settings are used. Stop that stack with the same
`TEST_STACK_DIR` and `node scripts/test-stack.mjs down` after deleting synthetic
users and Mailpit messages and recording zero remaining test rows.

The My Food AI shared-server capped stack uses `TEST_STACK_CAPS=1` under the
shared heavy lock, `nice -n 19 taskset -c 0,1`.
It uses 192 MiB per container, PostgreSQL 16 MiB shared
buffers, and one worker. Rootless cgroup CPU and cpuset controllers are unavailable on this
host, so optional CPU-quota/cpuset flags are not used. The inherited core 0-1
affinity and nice 19 are required and verified. CAP-CHECK.json records every observed stack process,
including conmon/container descendants, PostgreSQL and fixture servers, before
migrations and before test fixtures. Any affinity other than 0-1 or nice value
other than 19 stops the stack. This does not change host delegation or settings.

`TEST_STACK_POSTGRES_ONLY=1` runs only PostgreSQL and the migration replay.
It requires the capped launch above and an explicit `TEST_STACK_TEMPLATE` pointing
to the `pg` directory of a stopped owned disposable stack from before application
migrations. The script verifies that `auth.users` and `auth.uid()` already exist,
no application tables exist and the Auth user count is zero. It creates no Auth
schema, service, account or REST process. Missing Auth schema stops the replay;
move tests that require it to the Auth-dependent group. CAP-CHECK.json precedes
all application migrations, and TEMPLATE-CHECK.json records the bootstrap source.
The original template is copied, never modified. Use fresh output/env paths.

Capped Auth, REST and optional Mailpit use scripts/container-capped-entry.c,
a static aarch64 pre-exec launcher. Build scripts/build-container-capped-entry.sh
/absolute/output under the shared lock, nice 19 and taskset 0,1.
Set TEST_CAPPED_ENTRY to that output and TEST_CAPPED_ENTRY_SHA256 to its hash.
Startup verifies the digest, writes a per-stack executable copy into the owned
stack directory and mounts it read-only. It reads each image's actual command,
refuses drift from the reviewed command, and passes the executable path plus
that original command explicitly after the image. It inspects the created
container's entrypoint and command before starting it.
The launcher sets its own mask to 0-1, lowers priority to nice 19, verifies both,
then execs the specified image executable with its original arguments and
unchanged environment. It exits 121 on failure and has no libc, dynamic loader,
file/network operations or loops. PM accepted the pre-exec boundary and all
three local containers in qitem-20261204141009-672d8f0fc361ff14 and
qitem-20261204141320-955473b9b622e139.
CAP-CHECK still fails closed before migrations and fixtures. No running service
is adjusted and no host or production setting is changed.

## Disposable object-storage contract

`npm run test:storage` runs the explicit `tests/storage` integration group,
which the root unit selector does not discover. Start an owned, private local
S3-compatible store first; never point this group at production. Set
`MFA_S3_DISPOSABLE=1`, `MFA_S3_TEST_URL` to its loopback endpoint, and
`MFA_S3_TEST_ACCESS` / `MFA_S3_TEST_SECRET` to disposable credentials through
private environment configuration. The tests create a random bucket, use only
synthetic bytes, remove their objects and bucket, then close the SDK clients.
Stop and remove the owned store after the command, including on failure.
On the shared server, use the shared heavy lock, nice 19,
cores 0-1 and a bounded timeout, as for the database stack.

The recorded local contract uses native arm64 RustFS image digest
`sha256:cbe0f3db10595b7b5a9020f80b31430e9d92f69db7914e2d11fc5c14add0c25d`.
It checks atomic create-only PUT, conditional local copy, GET/HEAD bytes,
ETag and size, signed PUT headers, private GET and expired signatures,
cursor pagination and deletion. User-prefix refusal proves the adapter's
principal checks, not backend IAM isolation. The local copy uses GET plus a
conditional PUT and preserves content-type only; it does not prove R2's native
CopyObject metadata behavior or its destination-conditional header. Verify
that R2 operation against an explicitly authorized throwaway bucket before
wiring R2 into application routes. No versioning or object lock is required.

### Server media mirror (inactive by default)

`MEDIA_WRITE_MODE=supabase` preserves primary-only writes and reads. The PM may
activate `dual` after the live throwaway R2 checks, with server-only
`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
An optional `R2_ENDPOINT` must match that account. Apply 0108 before deploying
this worker; its readiness guard is rehearsed on the full local schema chain.
No browser upload or reserve/publish protocol changes.

In dual mode, server writers create the same key in both stores and stream
read-back SHA-256 verification. An existing immutable object must match; an
ambiguous acknowledgement is reconciled by reading that exact object. The worker
mirrors its already-loaded original and creates 320/640/1600 horizontal WebP q85
copies (`sharp-v2`, no upscale), then records each photo's readiness. Existing
primary derivatives win on retry, including across codec upgrades. Mask attempts
use fresh versioned keys; their persisted region references use those same keys.
A failed mask attempt may leave an unreferenced directory until the existing
whole-meal cleanup walks the full meal prefix on deletion, or D inventories it.
Removing one photo never sweeps other photos' active masks.
Removal visits R2 first so a failed mirror deletion leaves primary listing keys
available for the cleanup retry. Reads and signed URLs still use Supabase only.

The existing six-second sharp-v1 read-miss path stays primary-only in B. C must
remove it when serving v2, and catch-up builds v2 from originals rather than
copying v1. The original remains the stored 4096-long-side JPEG q85; model input
resizing is a separate change.

Mirror outages fail writes visibly. Transient mirror failures enter the existing
three-attempt job policy; its final attempt marks the owned meal failed (card
backfill leaves an already-ready meal unchanged). This includes corrections and
recomputes of previously ready meals, so enabling dual mode requires accepting
that outage blast radius. After an acknowledged card publication, obsolete-card
cleanup errors instead log the exact owned key for orphan follow-up and preserve
the publication result; they do not enter analysis failure. Losing unreferenced
card cleanup follows the same separate outcome. These log records are not a
durable cleanup queue. Avatar cleanup removes the two supported owned variants,
not an arbitrary live-prefix sweep; legacy strays and uncertain-upload orphans
remain part of the separate inventory/retention work. Read-back adds transfer and
latency, so activation requires measuring the whole per-photo sequence against
the real throwaway bucket. Changed request routes explicitly request a 300-second
runtime, matching the existing worker routes; this is a source declaration, not
an independently read project setting.

The pure mirror, encoder and readiness tests are in `tests/media-dual-write`,
`tests/media-write-server`, `tests/photo-variants` and
`tests/photo-mirror-readiness.test.mjs`. The database guard test is separate:
`npm run test:db` creates a fresh, uniquely named loopback PostgreSQL database
for `tests/db/photo-mirror-readiness.test.mjs`, supplies `PHOTO_MIRROR_TEST_DB_URL`
to the child, and removes that database when the child closes (including failure
or termination). It never reuses an inherited photo database URL. The test fails
if launched without its runner-owned database instead of silently skipping. It
rolls back its minimal fixture and exercises actual 0108 plus RLS, not a publication
replay. Full migration replay
and snapshot/readback/restore remain required before the PM's production apply.

The item-record-description DB tests exercise the installed schema directly. The historical0087 precondition/rerun, pre-migration JSON-loss, writer-body/ACL rollout and already-applied rollout-replay tests were removed after0087 and its successor writers shipped. Current pair constraints, copied snapshot compatibility and correction/remainder/barcode record preservation remain covered; the suite does not reconstruct a superseded0087 installation state.

### Environment-gated DB cases

The launcher supplies the disposable loopback database and application settings.
The mirror security test has no environment skip. Both capture-zone-name tests
run because SUPABASE_DB_URL is required before launch. The remaining mode gates
are the two signup confirmation profiles: signup-confirmation requires the
confirmation-on stack (MFA_STACK_CONFIRM=1 and its loopback TEST_MAILPIT_URL),
while signup-confirmation-off requires the default confirmation-off stack.
Each run must report which profile ran and which incompatible mode was skipped;
a missing required database variable is an error, not a passing skipped check.

After a job is killed, investigate the cause and reduce parallelism toward a
serial, lighter run rather than repeating the same launch unchanged. This
retains RT's #1550 operational direction quoted in the former startup document;
server load changes concurrency, not whether work continues.

Before restarting after a killed operation, check any production write and
restore it where necessary. A successful disposable test does not prove the
state of a production write. The removed launcher-specific “source review before
first use” clause was an extra admission gate; the launcher remains covered by
the normal code-review/Perplexity loop and its documented runtime boundaries.
