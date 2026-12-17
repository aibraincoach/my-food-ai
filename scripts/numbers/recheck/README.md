#990 one bounded number re-check operator

This is the current Dec9/10 tool, not a replay of the historical blind-study/TLS/stage packets. It scans ready, nondeleted meals across every account and all saved meals. Numeric rule predicates a1/a2/b/d/e/f/g1 come directly from14-rule-failures.sql; PostgreSQL evaluates their full NULL semantics. Saved unreadable data adds19-saved's x rule. Missing/empty foods and unavailable g1 descriptions are cannot-tell. Other statuses are outside this ready-number population and are not silently counted as checked.

The tool makes **zero model calls**. There is no model transport/import/call path; this is strictly below the absolute100-call limit. It never matches a new record, reads a photo, requests a USDA record, changes a quantity, changes a number rule, or adds a screen. It only rescales a failing current model item's already-selected exact cached record at its existing positive mass. Supplier identity/description/type must match; package/Branded/native-ml sources, copied/pinned/user items, GTINs, leftovers, active work, sheet drinks and active user-correction meals are preserved. Missing supplier nutrients never erase known values. Existing checkRecord rejects record-kind contradictions before any repair. Missing or conflicting authority remains cannot-tell; no failed meal is deleted.

## Commands and custody

Run at repository root with installed dependencies, psql, and an explicitly owned PGHOST/PGPORT/PGDATABASE/PGUSER connection. No default database, implicit owner password file, inherited provider configuration or database credential argv is used. PGSSLMODE defaults require; disposable loopback tests may explicitly choose disable. Named PGPASSWORD or PGPASSFILE custody is the operator's responsibility; do not source an owner environment. No production operation is authorized by source preparation.

```
node --import ./scripts/lib/server-only.mjs --import tsx scripts/numbers/recheck/cli.ts scan /TASK/PRIVATE/scan-1
node --import ./scripts/lib/server-only.mjs --import tsx scripts/numbers/recheck/cli.ts run /TASK/PRIVATE/run-1
node --import ./scripts/lib/server-only.mjs --import tsx scripts/numbers/recheck/cli.ts restore /TASK/PRIVATE/restore-1 /TASK/PRIVATE/run-1/repair-plan.private.json PLAN_SHA
```

Every output directory is newly/exclusively created0700; files are exclusive0600. Snapshots, raw SQL streams, plans, IDs, names and nutrition remain private. Only plain count reports are printed. Snapshots precede mutation. The restore plan's SHA is recorded before publication; restore verifies the private file's owner/type/mode/nlink/size and exact SHA. No outputs are adopted or auto-retried.

Whole CLI budget90s, no new SQL admitted after75s, psql child<=15s, SQL statement10s/lock1s, streams<=32MiB, maximum2000 entities and100 repaired source meals. The initial exact population count refuses before assessment/writes when the population is larger; it does not claim a partial all-account pass. These are finite bounds, not a measured fit claim. Source/API/module load is ordinary command startup; a selected root wrapper should independently capture actual exit/elapsed and physical closure. No hours-long run or collection is proposed.

## Repair and saved authority

The existing nutrition writer, synchronous sync_item_drinks and refresh_operator_saved_meal publish one guarded transaction. Post, current-item, nutrition, job, intake, owned-saved and retained-cache fences stop on the first drift. No model job is queued. A transaction-local operator job exists only when the existing saved writer requires it, then is deleted before commit. No card/image regeneration or asynchronous worker is launched.

A saved meal follows a repaired source **only** if its owned pre-repair items and drinks exactly equal the source's current canonical save representation. The existing saved writer then updates it. A detached, foreign-owned or distinct historical snapshot is assessed but remains untouched; current source data is not silently substituted for historical authority. Before writing, the same SQL rules judge the complete proposed after-state; a source still failing or unknown is refused. After publication a complete row readback must equal that proposed state before commit. Fixed counts require a previously failing entity now free of all flags, plus verified publication. In scan mode fixed is always0.

Restore reverses the same nutrition/intake/saved writers only while the full expected after-state and cached reference rows still match. It returns the exact before-state in one transaction, with no remaining operator job. Any later correction, changed job/cache/link/post/snapshot refuses. Lost write completion/capture is UNKNOWN, never a blind retry or success; retain private captures and use the independently guarded restore only after reviewing actual state.

Count fields are entity counts: checked=all scanned ready meals+saved snapshots; failed=entities failing at least one existing rule; fixed=previously failing entities verified clear after publication; cannotTell=unknown assessments or remaining failures with no justified replacement. Thus failed/fixed/cannotTell are not disjoint partitions. byKind separately counts meal/saved coverage. A remaining known failure is still reported, never relabelled passing.

## Verification owed

Scripted tests cover planning, protected authority, same-vs-distinct saved history, NULL-predicate composition, bounded reports, known-value preservation, writer/fence/restore source contracts, and fake-psql CLI snapshot-before-write/private artifacts. Fake transport is not SQL/RLS proof.

Authored tests/db/numbers-recheck-operator.test.mjs uses an explicitly disposable loopback database and actual migration writers: two accounts, owned saved snapshot, real SQL assessment/proposal/apply/readback/restore, protected user data, stale refusal, zero residual jobs, and b/e SQL-NULL counterexamples. Its SQL auth claims are controlled local fixtures, not GoTrue/session proof. It is UNRUN by the source author. Root must select and execute that bounded native gate, compiler/build/full checks, source/final-head reviews, and the one production operation/report. Production and product DONE remain unproved.

Projection limit: generated card images and existing structured summary comments are not rewritten by this tool. The readback/report concerns authoritative nutrition/intake/saved rows and the existing number rules. It does not claim refreshed image/comment UI; root must resolve any required publication projection before production closure rather than treating a row fix as a visible-card proof.
