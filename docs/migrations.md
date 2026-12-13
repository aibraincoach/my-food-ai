# Production migration status

## 0089 applied and read back; app released (2026-11-30)

`0089_stale_state_pt409.sql` was applied once on November 30, 2026,
under PM order `qitem-20261130151916-304066c40c691533` and the owner's
November 30 delegation of production database decisions to the PM.
The file SHA256 is
`c21116adabc7cde3c8d1b6cbd6fd276f2b7ed2b9dcf1d1105d82407c679d9fac`.

A durable private snapshot preceded the write. The guarded transaction changed
only custom stale-state SQLSTATE `40001` to `PT409` in ten production-matched
writer bodies, under 1 s lock and 5 s statement bounds. Read-back verified all
ten expected body hashes, unchanged owners and permissions, and zero public
function bodies containing the retired retry code. PostgreSQL exited 0 with no
stderr; the connection ended. No retry or restore was needed. The sanitized
receipt is `state/build/1334-pt409/PRODUCTION-APPLY-RESULT.json`; full database
output and the snapshot remain private.

PR #1472 at `afda63a3a8cafb4c56a0117419bbd30c3500de84` merged as
`6d25a28faa1cb84f35e112929e596ec0e1370e1c` under separate PM order
`qitem-20261130192121-682a3fc67514b775`. It maps stale-state conflicts to HTTP
409 and prevents retries; merging did not reapply 0089. From this app merge,
rollback requires reverting #1472 before restoring 0089's guarded original
bodies. See [the rollout and rollback contract](1334-stale-state-rollout.md).

The PT409 edits and recomputed pins in pending 0084/0087 are preparation, not
production application receipts. This entry authorizes no other apply, backfill
or production check, and does not close #1334.

## 0088 applied and read back (2026-11-30)

`0088_unknown_item_caffeine.sql` was applied once in production on November 30,
2026, under PM order `qitem-20261130134410-47ba74af831a4610` and the owner's
November 30 delegation of production database decisions to the PM.
The applied file matches merged `220934d0` and main `1523d38c`, SHA256
`ac03d32d8e3ad5287a8c0f9ae2921065a03a5a12a516151309ce11c3cb412370`.

One connection printed back 5 s statement and 1 s lock timeouts. Before DDL,
the three prescribed reads matched the 0047 constraint, `amount` NOT NULL,
and zero null amounts; their snapshot was saved privately. The reviewed SQL
ran in one transaction and committed. The two prescribed read-backs confirmed
the linked item-caffeine unknown branch and `amount` nullable. PostgreSQL and
the launcher exited 0; no retry or restore was needed. Private receipts are
in `state/build/1143-unknown-caffeine/0088-apply-20261130/RESULT.md` (sanitized
index; full database output is private).

PR #1458 subsequently merged as `e865439d` under its separate PM order and
deployed green on November 30. This receipt applies no other migration,
performs no backfill, and proves no coffee post. Rollback now requires rolling
its app back first; setting
NOT NULL fails visibly if unknown-caffeine rows exist. See
[the migration and rollout contract](1143-caffeine-migration.md).

## 0087 file-first preparation — UNAPPLIED and held (2026-11-26)

`0087_item_record_description.sql` is **UNAPPLIED and held**. Merging PR #1422
applies nothing. Apply needs the owner's written database yes and the PM's exact
order, after 0082 and 0084 apply and read-back. It must also follow any earlier
held migration (0078–0080 or 0085–0086) that changes a writer it replaces;
0087 pins all sixteen prior writer bodies and refuses a changed or missing body.
The PM sequences these applies, with read-back after each. On this base,
0078–0080 are absent/reserved and 0085–0086 do not change nutrition writers.

The additive columns and four constraints take an ACCESS EXCLUSIVE lock and
constraint-validation scan under 1 s lock and 5 s statement bounds. Old rows
stay null, with no backfill; same-ref copies keep their source row's null pair
by design. The separate #1421 app PR must validate the pair before writing
(an invalid pair fails the whole write) and merges only after 0087 apply.
No production apply, backfill or app switch is authorized by this status entry.
See [the complete writer inventory](1421-record-description-writers.md).

## 0086 file-first preparation — UNAPPLIED and held (2026-11-25)

`0086_mext_trace_reference.sql` is **UNAPPLIED and held**. Merging the files
applies nothing. It adds the typed MEXT trace identity and retention exception;
it has no app callers in this packet. Apply requires RT's written database yes
and the PM's exact order. The #1221 app waits for 0085 and 0086 apply/read-back,
the separately ordered night import, and its own exact-head merge order.
See [the trace rollout](1221-mext-trace-rollout.md).

## 0085 file-first preparation — UNAPPLIED and held (2026-11-25)

`0085_mext_food_reference.sql` is **UNAPPLIED and held**. Merging the
reference schema and importer applies nothing and imports no data. Production
apply and the night-time import each need RT's written yes and the PM's exact
order. The app matcher is a separate packet and the locale arm waits for
#1219 slice B. See [the MEXT runbook](1221-mext-rollout.md).

## 0084 file-first preparation — UNAPPLIED and held (2026-11-25)

`0084_structured_comment_messages.sql` is **UNAPPLIED and held**. Merging its
files applies nothing. Production apply requires RT's written database yes and
the PM's exact order, after 0082 is applied and read back. The local bootstrap
is not a production receipt. The separate #1219 A app switch waits for C-atomic
to deploy green, then 0084 apply/read-back and the PM's exact app-head order.
See [the structured-comment runbook](1219-structured-comment-rollout.md).
No old summaries are rebuilt or parsed.

## 0082 file-first preparation — UNAPPLIED and held (2026-11-25)

`0082_atomic_capture_zones.sql` is **UNAPPLIED and held**. Its presence on main
or a merged migration PR is not an apply receipt and does not authorize an
apply. Production apply requires RT's written database yes and the PM's exact
order. No production schema or data changes are performed by merging the files.

The additive zone overloads retain all old signatures for the deployed C1 app.
The separate C-atomic app PR may merge only after 0082 is applied and read back,
with the PM's exact-head order. The app PR must carry the migration merged by
this file-first PR unchanged. See [the apply/switch/rollback runbook](1368-atomic-zone-rollout.md).
The older status statements below are historical observations, not a current
claim about later migrations.


Current update, November4,14:07UTC:0053 and0054 applied/read back before #588 deployed.0055 activated after production reader SHA931ea7ccf89e4221b39aea849e841d4dcc1fa598 was verified READY. Compact format is active;4tagged rows,0repeated labels, required first-label fields intact and legacy claims fenced. No refusals. There are now no known outstanding migrations through0055. [Exact closeout](run15-report.md). The audit below preserves the earlier pre-application state.

Read-only observation: November4,2026,13:41–13:44UTC (20:41–20:44WIB,07:41–07:44MDT). Main `376e3306942161a5e659e8d99c85154c8ac26a35` was independently rechecked at13:49UTC. No migration or production data write was performed.

## Result and verification limits

No earlier-fleet migration is outstanding. All54 migration files on main are accounted for. The110 surviving application function bodies match production after processing CREATE, ALTER/RENAME and DROP in file order, allowing later migrations to supersede earlier definitions. Body comparison removes SQL comments and whitespace; it does not substitute for behavior tests. The schema comparison found no unexplained missing columns, indexes, constraints, triggers or policies. The local fixture deliberately excludes0024's external scheduler; its production objects were checked separately.

There is no application `supabase_migrations.schema_migrations` ledger in production. These are current-state checks, not invented application dates or proof that each historical data rewrite ran at a particular time. Earlier fleet reports supply application receipts where available. Storage's own migrations table is not the application's migration history.

0022 was reserved but unused and permanently retired, per [the historical PM snapshot](history/2026-10-31-pm-snapshot.md). Do not create or apply a placeholder.

## Earlier fleets

| Files | Fleet | Observed production state |
|---|---|---|
|0001–0034, including0005b/0007b/0007c, excluding retired0022|Earlier fleets through7|Expected surviving schema/functions present|
|0035|8|User call caps present|
|0036–0037|9|Soft-delete/purge and water-label definitions present; purge cron active|
|0038–0045|10|Unmark, deterministic conflicts, composer drinks, saved snapshots, modes and durable posting operations present|
|0046–0047|11|Separate drink-identification cap and alcohol constraints present|
|0048–0049|12|Feed indexes and feedback revision definitions present|
|0050–0051|13|Sugar-backfill evidence and summary RPCs present;0051 functions subsequently replaced by0052|
|0052|14|Both estimate-summary function bodies match production|

Specific readbacks:

- 0050:6 rollback-ledger rows,0 mismatches against current sugar values,0 remaining rows eligible under its original predicate. The invalidation trigger is present. Fleet13's application receipt separately records6 changed sugar rows and0 calorie changes.
- 0051/0052: both summary RPCs exist; anon/authenticated execute is false, service-role execute is true.
- 0024: worker target configured; expected once-per-minute wake cron active.
- 0036: expected purge cron active at `0 3 * * *`.
- Required extensions `pgcrypto`, `pg_trgm`, `pg_cron`, `pg_net` are present. Media bucket is private.

## Historical Fleet15 pre-application audit (superseded by the closeout above)

| File | Current state | Required order |
|---|---|---|
|0053_estimate_reader_rollout.sql|Unapplied: format table, normalizer/trigger and versioned claim overload absent|Apply reviewed preparation before deploying #588; existing readers continue to receive legacy format|
|0054_unavailable_summary.sql|Unapplied: production still matches0052 function bodies|Historical owner reservation is superseded by RT’s Nov30 PM database authority; PM decides any remaining scope and matching deployment|
|0055_approximation_once.sql|Unapplied: all4 provenance-bearing nutrition rows currently repeat their labels|Historical reader-first activation; completed as recorded in the closeout above|

The historical activation fenced old claim entrypoints and switched the database
format barrier atomically. Any remaining 0081 barrier-removal work and matching
application deployment are engineering decisions for the PM under RT's Nov 30
ruling; they do not require RT's personal approval. See
[engineering decisions](owner-process-rules.md#engineering-decisions). The old
packet and branch references are historical, not current deployment instructions.
Confirm current migration state before applying a reviewed rollout. Rollback
restores compact enforcement before reverting the application; it does not
expand owner rows. This documentation change applies no migration.

## Other historical material and data work

`origin/card-best-effort` retains0015_card_best_effort.sql, from closed/unmerged PR133. Its complete_post_without_card function is absent from production and unused by current main. No open PR delivers it. This is abandoned branch material, not a migration backlog. The branch and open-PR scan recorded here was a historical observation, not a current inventory.

Fleet10's item-drink backfill was run and retained10 unresolved name-query candidates. The same broad read-only query now returns12 ready/nondeleted current items without an item-linked intake. Coffee/tea/cola-like names are not a drink classifier; existing sheet drinks and foods can match. This is unresolved classification/reconciliation work, not proof of12 missing drink records and not an unapplied schema migration. No backfill was rerun.

The planned owner-admin promotion after #586 merges remains unperformed. It is a one-row role update, not a migration.

## Main migration inventory

Each file below is represented in production's current surviving state; later replacements are accounted for rather than replaying old definitions.

- `0001_init.sql`
- `0002_fdc_cache.sql`
- `0003_pin_search_path.sql`
- `0004_persist_analysis.sql`
- `0005_jobs_retry.sql`
- `0005b_profile_role_guard.sql`
- `0006_post_locations.sql`
- `0007_post_items_supersede.sql`
- `0007b_comment_corrections.sql`
- `0007c_feedback_revision.sql`
- `0008_post_media_kind.sql`
- `0009_posts_search.sql`
- `0010_post_media_phash.sql`
- `0011_posts_needs_input.sql`
- `0012_push_subscriptions.sql`
- `0013_profiles_hints.sql`
- `0014_model_calls.sql`
- `0015_posts_eaten_at_index.sql`
- `0016_intake_logs.sql`
- `0017_servings.sql`
- `0018_food_posts.sql`
- `0019_intake_logs_drink.sql`
- `0020_food_post_photo.sql`
- `0021_known_nutrition.sql`
- `0023_photo_publication.sql`
- `0024_worker_wake.sql`
- `0025_barcode_corrections.sql`
- `0026_saved_meals.sql`
- `0027_not_eaten.sql`
- `0028_multiple_leftovers.sql`
- `0029_drinks_from_items.sql`
- `0030_delete_and_remove.sql`
- `0031_agent_tokens.sql`
- `0032_identify_provider.sql`
- `0033_pending_items.sql`
- `0034_renew_lease.sql`
- `0035_user_call_caps.sql`
- `0036_soft_delete_posts.sql`
- `0037_water_tile_labels.sql`
- `0038_unmark_not_eaten.sql`
- `0039_feedback_conflict.sql`
- `0040_composer_drinks.sql`
- `0041_saved_drink_snapshots.sql`
- `0042_modes_hint.sql`
- `0043_food_post_operations.sql`
- `0044_copy_post_operations.sql`
- `0045_drink_post_operations.sql`
- `0046_drink_identify_cap.sql`
- `0047_alcohol_intake.sql`
- `0048_feed_post_indexes.sql`
- `0049_feedback_revisions.sql`
- `0050_sugar_total_backfill.sql`
- `0051_approximation_summary.sql`
- `0052_estimate_summary.sql`

## 0090 — nutrition resolution facts and diagnostic retention (held)

File-only in PR #1491; not applied by this ledger. Requires the applied 0082/0084/0087 writer chain and a separate exact PM apply order. The migration pins all 16 nutrition writers before adding item_nutrition.resolution, posts.open_identify_failed and the fenced persistence wrapper. No backfill. App merge follows successful apply/read-back; this app calls the text-summary overloads retained by 0084.

Snapshot the existing columns and affected pg_get_functiondef/ACLs, including retention_trace_candidates, before the ordered apply. Read back the columns, wrapper ACL, writer pins, and plain 30-day retention body. Limits remain 5 seconds per statement and 1 second for locks. Constraint validation can time out safely on a large table; stop rather than retry or raise limits without a new order.

Rollback requires a separate order and app rollback first. It is destructive: it drops both new columns and facts written after apply. The down guard pins the changed writers and the new retention function; down restores the 0072 retention definition (45 days, USDA and failed-open exceptions only), never the removed 0086 MEXT exception. The initial rehearsal using the obsolete 0086 snapshot is superseded by corrected-chain proof.

## 0091 — three daily capped retention schedules (held)

File-only in PR #1491; not applied by this ledger. Requires only 0071–0073, so the PM may order it independently before 0090. Stable schedule names are my-food-ai-retention-cron-runs, my-food-ai-retention-model-calls and my-food-ai-retention-jobs; one batch daily, caps 5000/1000/1000. Each command has transaction-local 5-second statement and 1-second lock limits.

Before apply, snapshot cron.job, read the three dry-run counts, and make the required private backup of traces the first runs would delete. Read back exactly these three additional schedules alongside existing jobs. The down file unschedules only these names and preserves audit counts; deleted rows require their separate backup/restore process. Check retention_summary only under a separate subsequent order.

## Audit evidence

Private read-only catalog snapshots and comparison output are retained under `run15-core/uploads/run15/`: migration-production-catalog.json, migration-local-catalog.json, main-migration-audit.json and migration-extra-production.json. They are excluded from the PM archive. This Markdown records the sanitized results. SQL used read-only transactions and read-only connection defaults; no worker RPC, migration, provider or backfill was invoked. The owned local PostgreSQL process briefly reopened for catalog comparison and was stopped afterward.

## 0092 remove one food photo — NOT APPLIED

Adds the durable uncorrected removal-analysis base and service-only fenced wrappers for removals and known photo additions; extends owner_remove_post_data. Existing nutrition-writer bodies remain unchanged. Local apply/contract/down/reapply PASS on production-shaped disposable DB,188 existing functions unchanged excluding the intentionally replaced removal function. The Dec 4 guard amendment requires the two existing text callees and permits 0084's structured overloads. It preserves all three 0092 function bodies and their grants; text messages remain valid. Fresh replay may apply 0084/0087 first. See docs/1484-remove-food-photo.md. No production authority.


## 0095 removal identification facts — UNAPPLIED, source under review

Extends the single removal rebuild entry point after 0090 and 0092. It calls 0090's private shared fact writer under the same post-before-job locks and transaction, requires typed identification on fresh bases, and preserves the 8-argument RPC and service-only grant. It has no dependency on 0094 (follow visibility in a separate PR). The guarded down restores the original 0092 body before 0090 can roll back. Production sequencing and gap checks require the exact planner/PM packet; no reapplication of 0092 is needed.

## 0097 unknown item alcohol — NOT APPLIED

Extends the 0088 intake constraint so an item-linked alcohol row may have a null amount, retaining independently measured caffeine without inventing alcohol or counting alcoholic liquid as water. Sheet alcohol still requires 1–500 g; the water and caffeine rules stay the same. No data is rewritten. The rematch PR now uses provisional 0106; 0097 has no dependency on it.

Apply before the #1508 app deployment, only after the planner confirms its snapshot/apply/read-back packet and the PM orders production. Snapshot the constraint definition and alcohol/total row counts; read back the new definition, nullable amount column and unchanged counts. Lock timeout is 1 second and statement timeout is 5 seconds. The down step restores the exact 0088 rule and refuses to run while any unknown alcohol row exists; it never deletes rows or invents a gram. Rollback needs its own order.

## 0103 saved-copy repair — additive, pending rollout

The standalone saved-copy repair commits prepared portion/nutrition updates and
sheet-intake replacement under the copied post lock. Provider resolution remains
outside SQL. Both new RPCs and the bounded repair receipt table are service-only.
The complete current-item/nutrition snapshot plus eaten time and servings fences
same-ID edits through an opaque SQL-issued version, preserving numeric precision
across the JavaScript JSON roundtrip. An unchanged repaired state and identical original intent allow
concurrent or lost-ack retries; a later edit, cancellation, or deleted post refuses
repair. The existing pre-repair publication window remains; this change does not
make initial saved-copy publication atomic with its provider-backed repair.

Apply 0103 before the app caller switch, with separate production authorization.
It changes no existing function or intake constraint. The old unknown-intake
behavior is retained: remove only water/caffeine micros and portion estimates,
without inventing intake. Existing zero-caffeine sheet refusal remains unchanged.
Rollback requires app rollback first, then
`supabase/rollbacks/0103_saved_copy_repair.down.sql`; dropping the new receipt table
loses repair acknowledgements. Migration numbering must be rechecked at merge.

## 0106: operator rematch nutrition facts

The unapplied 0078/0096/0103 rematch migration is provisionally renumbered to 0106.
Main now owns 0103 saved-copy repair; PR #1372 reserves 0104 and PR #1377
provisionally reserves 0105. Recheck numbering at merge. Never apply the old
0078, 0096 or 0103 hot-pot file. It follows 0087, 0090 and 0095 in a fresh replay. It requires the
0090 fact writer, the exact pinned body of persist_analysis_initial(uuid,jsonb,text),
and absence of persist_operator_rematch. It creates private write_item_nutrition
(uuid,jsonb) with no grants, replaces only the nutrition INSERT in that fresh
writer with a helper call, and creates the service-only rematch entry point.
The other fifteen writers are unchanged; their later consolidation is #1537.
Both callers retain their existing post/job fencing. Rematch now stores record
description, type, resolution and nutrient columns through the same decoder.
Apply only after chain A and the planner's exact-head review, with snapshot,
read-back and restore. Restore is supabase/rollbacks/0106_hot_pot_rematch.down.sql;
it checks the replaced bodies before restoring the exact 0090 fresh writer.
The 24-post production rematch remains skipped; these changes do not authorize it.

PR1392 uses provisional 0107_structured_current_publication.sql after main 0105 and PR1354’s 0106. Recheck the next free number before serialized merge/apply; these additive structured overloads delegate to the installed publication writers and do not replace the hot-pot writer helpers.

## Dec 9 current-main shipment

Migration 0112_profile_display_names.sql is the canonical schema. Apply and read back before app deployment. The matching supabase/rollbacks/0112_profile_display_names.sql restores discovery RPCs and disables the setter while preserving entered names, normalization and constraints. Deploy the compatible old app before rollback. Native rollback tests retain name/ACL/body-drift guards. Historical 0107 assignments are superseded.

## 0137 photo screening — local candidate, not applied to production

Apply `0137_photo_screening.sql` after 0136 and before deploying the matching
screening app. It adds no historical scan or backfill. New or replaced photo
media start pending; the matching worker records the generation and digest of
the exact model-input bytes. Missing answers or digests retain the outside hold.
Existing photos without a screening row keep their previous access contract.

The migration replaces the current social/public/share/admin read functions and
adds private screening, inspection-receipt and decision-audit tables. Photo
responses revalidate current access and render the exact checked original bytes;
screened responses bypass unbound path caches. Owner release/remove requires an
original-response receipt for the current generation and commits its audit with
the decision. Non-owner admins have no screening bypass. The owner review-list
screen and decision controls are not part of this backend change.

Before production apply, use the PM's migration route: snapshot the replaced
function bodies, ACLs and relevant trigger definitions; verify the migration
owner can create the Storage metadata triggers; apply with the file's bounded
lock/statement timeouts; read back the definitions, private grants and triggers.
Do not rewrite or inspect historical photos as part of rollout. Local Storage
metadata-event tests do not establish hosted byte/metadata commit atomicity;
served screened originals are independently bound to their inspected digest.

For rollback, retain the screening schema, holds and decision audit and deploy
only an app version compatible with those gates. There is no destructive down
script in this PR. A later schema removal needs its own reviewed restore plan:
retire dependent app/worker callers, restore the snapshotted reader definitions
and ACLs, then retire the new admission/Storage triggers and functions in
reverse dependency order. Preserve screening and decision evidence rather than
dropping it or treating held photos as previously approved.

## 0139 rebuild mask retirement

Coordinate `0139_rebuild_mask_retirement.sql` with the matching worker. The migration records old mask paths when a rebuild is queued and enqueues cleanup when a committed rebuild finishes or an attempt becomes terminal. The worker checks all committed item rows and stored analysis-base rows before deleting an exact mask path.

Before applying the migration, stop new claims by the previous worker and let its in-flight jobs finish. Keep claims paused while applying and verifying 0139 and deploying the matching worker. Resume claims once only the matching worker can claim jobs and the reference-check function is available. Previous workers require a legacy `paths` array, which retirement jobs can omit. The matching worker can also call the new reference-check function while handling a legacy removed-photo job.

For rollback, disable both retirement triggers and drain queued retirement jobs with the compatible worker before restoring the previous worker. Retain the reference-check function until all callers have stopped. Existing media writes and photo reads do not require a data rollback.
