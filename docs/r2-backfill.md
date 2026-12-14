# Bounded R2 backfill

The advisory planner selects old referenced descriptors within the same shared object and byte limits, preserving generation/content metadata. Zero-byte or oversized objects are reported as unsupported; overflow is deferred. It never verifies deployment or source immutability and starts no timer or copy.
`executeR2CopyBatch` executes one explicit chunk of at most 25 objects, 20 MiB
per object and 64 MiB total. Objects run serially. A five-minute admission
budget aborts source reads and catalog operations and prevents another object
or certificate from starting. An in-flight PUT finishes under its store adapter
transfer deadline; the caller signal does not promise to cancel that PUT.
Use a bounded operator process, retain its journal privately, and reconcile the
exact selected chunk after an interruption. No automatic retry loop runs here.

The executor uses the actual media store create-only/readback helper, transfers
exact source bytes with SHA-256 and size checks, preserves declared content type
and cache max-age, and refuses unsupported metadata rather than changing it.
Equal existing destination bytes reconcile. Different bytes or content metadata
stop the batch; neither source nor destination objects are deleted. Catalog
publication is last, after a second source fence. The service-only catalog
adapter uses INSERT and exact readback, never UPDATE/upsert. Lost catalog
acknowledgements reconcile only an exact existing certificate. Per-object
started/certified/failed outcomes are durably recorded by the operator's journal
adapter. An incomplete chunk never reports complete. Journal history is not
permission to skip source, destination or catalog checks on resumption.

## Production order

Planner ruling, 2026-12-09 14:48Z: merge #1587 code, then #1497; verify the writer
in production; retire media_owner_update and media_avatar_update together in
the chain's final migration; only then perform #1587's bounded production
backfill. Serving activation and removal of on-demand resize (#1614) follow.
No certificate may be issued before the source path/generation is frozen.
An old timestamp, caller-supplied deployment SHA or successful read does not
prove immutability while an update policy or old overwrite capability exists.
Recent or ineligible objects are deferred immediately. No two-hour wait starts.

The operator integration must bind an actual complete private inventory and
reference classification, selected source generation, backend/account/bucket,
live writer/policy evidence, and a durable private journal to this executor.
Its generation fence must check those real sources before transfer and again
before publication, and fail when source updates remain possible. The internal
injected fence is an operator interface, not proof by itself or an authenticated
HTTP endpoint. MediaStore.list cannot supply hash, byte count or reference state.
Unavailable inventory is never treated as unreferenced. No production operator
has been executed, inventory collected, certificate issued or serving route
activated by this code change. The same #1587 item retains that production work
after the approved #1497 prerequisites; no extra stage row is needed.

A Node operator imports this server-only module through the existing server resolver:
`node --import ./scripts/lib/server-only.mjs --import tsx <operator.ts>`.
Plain Node without that loader is unsupported. Catalog byte counts must be safe
JSON integers; a stringified bigint is refused instead of silently coerced.


## Serving

`MEDIA_READ_MODE` defaults to `supabase`. Set it to `r2` only after the
`node --env-file=<private env> scripts/r2-count-check.mjs <inventory.json> --sha all --out <private-dir>` exits 0: inventory = verified + source-gone (unreferenced),
failed = 0, missing = 0, copied-uncertified = 0 and referencedNotCopied = 0.
A nonzero exit blocks the serving switch. Run the check immediately before
the switch, against the same inventory, with `--sha all`. If a later dual-written
upload lacks a certificate, capture a fresh inventory, rerun the create-only
backfill to reconcile and certify the equal R2 bytes, then recheck. It re-reads live
references and refuses newly referenced objects outside the inventory unless
they have matching R2 bytes and a certificate. `MEDIA_WRITE_MODE=dual` must be
live before inventory capture so concurrent uploads reach R2 too. Then perform
deployment checks. The owner feed, public meal photos, social photos,
share images and current avatar routes resolve their existing authorization
before reading. In `r2` mode every serving read goes to R2 through one
wrapper, `withR2Reads` (src/lib/media/store/read-server.ts), under the
caller's own principal. There is no Supabase fallback: a missing R2 object is
an error. So `r2` is set only after the backfill has copied and verified every
inventoried path. Reads of fresh browser uploads (publish, attach and label read) use staging
objects until publication. The worker photo loader reads R2 in r2-only mode. After
backfill and the read switch, set `MEDIA_WRITE_MODE=r2-only`. Worker originals,
variants, cards, masks and avatars then use R2. Publish/attach/food requests keep
staging until their publication RPC commits, then delete it in that request.
Retries reconcile existing immutable R2 copies. Cleanup lists R2 and Supabase
sequentially and removes from both. R2-only writes with Supabase reads are
refused; `/api/health` reports the invalid media configuration with HTTP 503.


## Retire Supabase primary copies

After 0137a and the generation writers are live and the legacy-null draft
count below is 0, apply 0161 first, then merge/deploy the retirement code, then
activate its cron after the worker deployment is verified. Read back `pg_policies`: neither
`media_owner_update` nor `media_avatar_update` may remain. Inventory and
backfill start only after this read-back and the authenticated UPDATE-denial
DB test. Apply 0160 only after the new serving deployment is live.

After backfill, run the SHA-256 count command immediately before the R2 read
switch. Check production photo access, then enable `MEDIA_WRITE_MODE=r2-only`.
Record the start of the first verified production R2-only write interval,
including an earlier attempt if it accepted writes. For count, retirement and
disposal commands after cutover, set `MEDIA_R2_ONLY_SINCE` to that UTC timestamp.
The gate checks canonical references independently of the Supabase listing:
originals, feed images, cards, labels, historical and current outlines, and the
avatar variants the app serves. Stored outlines in a removal-replay base are
references too. An R2-only reference without a backfill certificate passes only when
R2 reports an image with nonzero length and a Last-Modified time at or after
the recorded cutover. Missing references appear in the per-path report and
fail the gate; lazy widths without a primary copy remain optional. This does
not make an uncertified Supabase object eligible for retirement.

For the approved four pre-existing absent references, set
`MEDIA_R2_KNOWN_MISSING_FILE` to the private retirement manifest. The count
tool checks its reviewed SHA-256 and allows the exception only when the live
canonical 404 set exactly matches it and each listed path also has no Supabase
object or certificate. A recovered path or a new missing one requires review
of the evidence and manifest before the gate can pass.

First list deletion counts with:

```
node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-retire-primary.mts <inventory.json> <count-summary.json> <private-journal-dir> --dry-run
```

Review that report, then use `--execute` for the same inputs. The command
checks live production media health/modes, re-reads current references and live
upload protection, and verifies a catalog certificate and R2 SHA-256 against each source before
removing only Supabase objects. It handles at most 25 objects per batch, journals
before and after removal, and reads back that the primary rows are gone. R2 is
never deleted by this command. Live drafts and pending attachment uploads stay
protected. Interrupted runs reconcile missing primary rows on the next run.

The bounded five-minute worker sweep retries explicitly recorded staging left
behind by a post-commit deletion failure, excluding published originals/feed
copies and active avatars. It is inactive before r2-only writes;
its service-only inspector also refuses if the overwrite policies reappear.
Report final Supabase media bytes and the per-meal/R2 totals after deletion.

## Recovery and rollback order

If a certified R2 object disappears while its Supabase source still exists,
rerun the bounded backfill for that path. It compares the source SHA-256/size
with the existing certificate and recreates only a missing R2 key, create-only.
A conflicting object, changed source or outage stops recovery. The original
certificate stays unchanged. Re-run the complete count gate after repair.
After primary retirement, recovery requires byte-identical backup bytes; hashes
and sizes cannot reconstruct a photo. Stop retirement and report the missing
object, restore an available backup, and verify it against the certificate.
Without such bytes, report the data loss; preserve the failure visibly.

R2-only writes are one-way with respect to deleting staging. To roll back,
first deploy `MEDIA_WRITE_MODE=dual` while retaining `MEDIA_READ_MODE=r2`.
Restore and verify all missing Supabase originals/derivatives from R2 or backups
before enabling Supabase reads. Changing reads to Supabase while primary copies
are absent breaks media. Keep R2 reads active throughout that restoration.

A zero-shot reservation cannot gain shots on re-reservation: the original
reserve RPC refuses changed shot metadata. The DB guard tests this through
`publish_authored_post`, so an existing zero-shot legacy reservation cannot
silently become an unversioned photo reservation.

The retirement tool leaves every uncertified object in Supabase, referenced or
not, and records it as uncertified. Deletion requires a catalog certificate plus
equal source and R2 hashes. Report those retained counts separately; unreferenced
uncertified deletion requires its own explicit decision and dry-run evidence.
The sweep reads only exact failed post-commit staging records. It excludes
published post_media originals/feed copies and active avatars; those primaries
are retired only by the operator after the count and health checks.

Live draft uploads remain on Supabase until publish. The gate ignores shot
reservations with no uploaded bytes, verifies that uploaded live stages whose storage rows remain still
exist on the primary, and never requires their R2 copies. If in-flight misses
occur, retry the gate with a bounded attempt and report remaining failures;
never force the switch. The retirement inspector protects those live stages.

Each failed staging retry records its attempts, last error and attempt time.
Other rows continue in the same sweep. After five failures a row is excluded
from automatic selection and remains visible in r2_primary_staging_retry for
operator repair/reconciliation; it is never silently discarded.

Roll out 0161 before merging/deploying 1784: the versioned writers must already be
live. 0161 creates the retry table and functions and retires overwrite policies,
but deliberately starts no cron, so the old worker cannot receive a new payload.
Keep dual writes/Supabase reads. After the 1784 worker deployment is live, enable
its sweep with:

```sql
select cron.schedule('r2-primary-staging-sweep','*/5 * * * *','select public.queue_r2_primary_sweep()');
```

Read back the cron definition. The old worker sees no sweep jobs before this
activation; the new code has its table before any r2-only publish can use it.
Retry-row clearing after a successful primary removal is best effort, without
an inspector scan; a stale row cannot be selected because listing joins existing
storage objects.

Immediately before 0161, verify 0137a is applied and its versioned writers are live.
Save the pg_policies rows for media_owner_update and media_avatar_update
before applying: schemaname, tablename, policyname, permissive, qual, with_check,
roles and cmd. Keep that private snapshot in the deployment evidence. Rollback
restores exactly those predicates/roles/commands from the snapshot.

Count usable unpublished legacy reservations: cleanup_job_id is null, OR its
job is queued and not yet due. The count must be 0, regardless of reservation
age or stored objects. Also save the separate no-job count below; it must be 0.
Save each query with its raw result immediately before applying 0161. If any
no-job legacy draft exists, stop and report its id. No draft rows or bytes are
changed by this preflight. Expired job-backed drafts remain excluded because
publish refuses a missing, finished or due cleanup job.

```sql
select count(*) from public.post_upload_drafts d
left join public.jobs j on j.id=d.cleanup_job_id
where not d.published and d.upload_generation is null
and (d.cleanup_job_id is null or (j.status='queued' and j.run_after>now()));

select count(*) from public.post_upload_drafts
where not published and upload_generation is null and cleanup_job_id is null;
```

After cron activation, read cron.job to confirm its exact schedule/command,
queue one sweep and read back its job id. Let the deployed worker handle it;
read back its terminal status/result before calling payload activation proven.
In dual mode this proves worker payload acceptance only. Actual sweep deletions
are proven later during the R2-only retirement step.
Rollback: unschedule r2-primary-staging-sweep before rolling back the worker.
Keep 0161's additive table/functions. If restoring overwrite policies becomes
necessary for an application rollback, stop backfill and retirement first,
restore only the snapshotted policies and invalidate/recompute the copy gate
before any future R2-only switch. R2-only write rollback still follows the
restore-primary order above.

Only integrity refusals consume staging retry attempts. Timeouts, aborts and
R2/Supabase unavailability stop the sweep without incrementing attempts.

Existing expired reservations cannot obtain fresh upload URLs: reserve_post_upload
(0023_photo_publication.sql:46) refuses an existing draft older than one hour.
reserveUpload (upload-draft.ts:99) throws on that RPC refusal before calling
signShotUploads. Existing capabilities expire before the three-hour cleanup.

## Operator runtime

Use Node24 for production operations, with the server-only and tsx loaders.
Both executable TypeScript entrypoints use .mts so top-level await and their
ESM dependencies load as modules in this CommonJS package. The exact copy
commands are:

```
node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-backfill.mts <inventory.json> <private-journal-dir> --dry-run
node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-retire-primary.mts <inventory.json> <count-summary.json> <private-journal-dir> --dry-run
```

Tests start both entrypoints as actual Node24 child processes against the
local stack. Helper-only tests did not exercise the old entrypoint module
format and therefore missed the startup error.

### Existing-copy cache reconciliation

Existing R2 objects with equal SHA-256, size and content type can be certified
when only Cache-Control differs, the R2 object existed before this attempt,
and its Cache-Control is absent. Fresh writes losing the expected header and
pre-existing objects with any unexpected present value still fail. The backfill reports `cacheControlDiffered`
and journals `cache-control-differs`; it never rewrites the existing object.
Content encoding/type or byte differences still refuse certification. Older dual
writes could omit R2 cache metadata while Supabase defaulted to max-age=3600.
Cards signed via the R2 read store inherit R2 response metadata, so an absent
Cache-Control means no explicit one-hour browser-cache lifetime for that card;
its PNG content and display are unchanged. New cards explicitly set 3600 seconds
on both stores.

A retry after a failed fresh write can see that object as pre-existing. The
planner accepts certification if its bytes/type still match and only the cache
header is absent. After copying, report all paths whose journal contains a failed
entry followed by a `cache-control-differs` certification; do not silently erase
the earlier failure.

### Audited obsolete-object disposal (#1486)

The generic retirement command preserves uncertified objects. The separate
`scripts/r2-dispose-obsolete.mts` command is for the planner-approved, exact
1,483-path obsolete/orphan manifest only, after the SHA count gate, production
R2-only checks and explicit operator go. It never runs in the cron worker.
Save the manifest's SHA-256 in the approval evidence. Each manifest row must
exactly match its original inventory row, have no references, and match an
approved class and narrow path shape. Re-run the historical mask/card reference
audit immediately before execution. The script independently checks live media,
live drafts, historical items, removal-analysis snapshots and job payloads; a
changed candidate or one referenced at inspection refuses the chunk before deletion. It refuses
original orphan deletion while the account exists.

```sh
node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx \
  scripts/r2-dispose-obsolete.mts <inventory.json> <approved-manifest.json> \
  <approved-manifest-sha256> <private-journal-dir> --dry-run
```

After approval of those exact bytes, use the same command with `--execute`.
Execution runs a fresh full SHA count gate and requires healthy R2-only reads
and writes. It removes at most 25 paths per chunk with a one-second pause,
fsyncs per-path journal records, and requires a zero-row primary read-back.
Any failure stops the run. Reconcile the journal and live storage before an
explicit resume; already absent paths are recorded without another delete.
No R2 object is removed by this command. Rollback cannot restore deleted obsolete
bytes; only the audited obsolete paths are admitted.

Disposal additionally defers (`deferred-recent`) every object created or updated
within 24 hours and every candidate whose post has a queued/running job. Deferred
objects remain intact for a later explicitly approved run; this does not weaken
the checks for references at inspection. Execution rechecks production health every ten chunks and
stops if R2-only reads/writes are no longer healthy.

A non-empty disposal journal requires explicit `--resume`, including for dry-run.
The dry-run byte total includes only currently present, admitted objects; deferred
and already absent paths do not inflate it. A final health check runs after the
last chunk. Deferrals may require a later approved follow-up after the 24h age floor
or active job clears, using the same manifest and `--resume` with fresh guards.

The one-off is bound to production project `ukudowbsfmofisekahqb` and health origin
`https://noexcusesfoodapp.tech`. Dry-run and execution print only the DB host,
project reference and health origin, then refuse a SQL/API/site mismatch before
any mutation. Local DB tests require all endpoints to be loopback. Inspection
and storage removal are separate requests: the 24h floor, active-job deferral
and immutable-row fence mitigate the intervening window; they are not an atomic
reference lock. Re-run the explicit audit immediately before the operator go.

`--resume` is a guard against an accidental journal reuse, not a replay engine.
Reruns remain safe because already-absent paths are inspected and recorded without
another removal; the live guards run again for every remaining candidate.

## Pre-generate immutable photo widths before R2 reads

A cold width miss can exceed the six-second serving deadline while its dual
write is verified. Keep reads on Supabase and writes on dual during this step.
The pre-generation tool uses the same resizeSharpPhoto encoder as serving.
It never overwrites an object: an existing byte mismatch stops the chunk.
Only exact SHA/size-verified dual copies receive a media_r2_copy certificate.
Originals must already have verified R2 certificates, including new photos
created since the first inventory (run a bounded backfill catch-up first).

Run the dry run and send its counts to the planner before execution:

    node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-pregen-variants.mts <private journal dir>

Use four disjoint original-path slices, with a separate private journal for
each. Each invocation executes at most 25 variants/64 MiB, one original and
encoder at a time per slice, then pauses one second. Repeat only after checking
the chunk result; --resume permits a non-empty journal but certificates and
live objects, not journal entries, determine the next chunk.

    node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-pregen-variants.mts <slice-0-journal> --slice 0 --execute --resume

Run the same command with slices 1, 2 and 3 in their own journal directories.
Any failure stops admission in all slices at the current chunk boundary;
report it. On any 429, 5xx or timeout, resume with one slice only (omit --slice)
after the other invocations finish. Never overwrite or bypass a refusal.
After completion, a fresh global dry run must show zero missing at every width
and zero toCertify. Run the fresh full SHA count gate before the Stage A retry.
The cold-path fix and its preview latency proof are also required before retry.

### Cold width creation after the response

Image routes return an authorized, freshly encoded image before cache writes.
Next after() then persists the immutable width with a fresh database client and
a separate transfer deadline. The writer still verifies both stores in dual
mode; r2-only verifies the R2 write. A removed photo reference prevents the late
write. No source error, authorization error or R2 read failure is hidden.

Cache persistence is best-effort and logs a failure without truncating an
already-served image. A later view can regenerate a missing width; this is not
a certificate or a fallback to primary reads. Pre-generation and the count gate
remain the durable proof for the existing library.


### Unsupported originals during variant pre-generation

The live width gate requires zero missing sharp-v2 widths for every **decodable**
referenced original. Non-JPEG bytes are also unsupported by the serving path
(readFeedSource requires JPEG), even if another decoder recognizes their format.
A certificate-verified original that Sharp cannot decode is
recorded in the fsynced journal as skipped/unsupported-original, with its original
path and SHA-256. Its widths are excluded on resume; the dry-run report lists each
unsupported original with path, post ID and status. Preserve the original bytes
on both stores. Any certificate mismatch, network/timeout, fence or other error
still stops the batch. Unsupported is never a retirement exemption: removing its
primary copy still requires the certified R2 bytes with the same SHA.

For the #1486 historical screening recovery, run
`scripts/r2-restore-historical-screens.mjs <manifest> <approved SHA-256> <post ID>`
with the verified production environment. The default previews one meal. Use
`--execute` for an approved meal only after reviewing its frozen provenance.
The tool checks the R2 certificate bytes, current media path, screen generation,
and pending fields, and reports any rows that changed. Screens with a human
decision or an active meal job stay protected.

For the #1486 screening recovery of photos without a proven historical state,
`scripts/r2-queue-screen-recovery.mjs <manifest> <approved SHA-256> <post ID>`
previews one live meal. Use `--execute` only on the reviewed worker deployment
after its screening SQL has been applied. Check each job and its saved screening
results before queueing the next. The job screens only the frozen R2 photos with
the approved source digests. It leaves meal status, nutrition, cards, deleted
meals and human decisions alone.

Apply the reviewed screening RPC migration with a one-second lock timeout and
verify its body and grants before merging the worker. Prove a fresh normal team
upload still screens and is visible to the other team account, then prove one
recovery job before the batch. Record every photo's clear, flagged, or unknown
verdict from SQL. An unknown remains held and must be listed for an approved
new screening attempt. Partial queue admission leaves the whole meal untouched.

Removing a Supabase original or feed still referenced by `post_media` runs the
0137 storage trigger, which resets its screening generation to pending and
hides it from share and social reads. Certified byte equality alone does not
preserve that state. #1486 retired the last primary copies and recovered the
affected screen rows. Keep the trigger for ordinary storage changes. A normal
R2-only publish removes staging before the worker records its decision, and
a publish retry after staging is gone must preserve that decision.
