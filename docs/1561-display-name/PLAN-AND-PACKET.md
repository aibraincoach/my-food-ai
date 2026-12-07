# #1561: source candidate, schema-first release and preserving-names rollback

Product source: `188e8723acbd4080648f3f90f95eac4244dbb71f`, based on `79a07a20d6042735db9c55d2b9ede7959d4001ed`. Planner P4 / qitem-20261207045751-19374e716e6f4fea; source ownership/ACL requirements in review row qitem-20261207084604-3f8318e8. This is a publication candidate, not an applied migration, production-ready release or issue-DONE verdict. The SQL remains UNASSIGNED outside numbered migrations.

## Behavior and boundaries

The candidate adds an optional display-name editor to Profile using existing Sheet/Field/Button components. Users can set, change or clear a name; Profile and People search render it alongside the existing handle. Search matches a case-insensitive partial name or handle, including Japanese. Handle URLs and the stored handle do not change. The existing provisional layout does not require a new designer consultation before source publication; actual EN/JA UI proof remains owed.

Names are trimmed, empty becomes NULL, and the limit is 80 Unicode code points rather than UTF-16 units. C0/DEL/C1 controls are rejected. The database trigger/constraint enforces the same Unicode-space trimming, length and single-line rules on direct writes. Existing profiles start with NULL; no history/data backfill is performed.

The PATCH route authenticates first, accepts exactly one display_name field and calls a session-owned setter without any target-account input. The service validates the submitted value and exact persisted response. Invalid/23514, absent-profile and denied writes map to 400/404/403; missing schema or malformed/unavailable replies fail visibly with 503. There is no fallback or automatic write retry.

The 0094 account-discovery eligibility, authenticated gate, wildcard escaping, 30-per-minute limiter, 20-result cap, avatar capability addresses, follow/count behavior, profile-owner RLS and 0100 role guard remain. Partial-name matching is added to that existing eligible set; it does not create a new anonymous/member policy. Future changes to anonymous-account discoverability must be reconciled at integration, not guessed here.

Only the authorized profile/search projection gains display_name. Search results use the raw stored handle; explicit profile callers retain the existing @ decoration. Displayed text is escaped and has an explicit name/handle separator. Meal/public-meal/private-link DTOs do not gain display_name, even with a name-on link. The private-link DTO projects out unexpected display-name fields before page/metadata consumption. User captions and the accepted handle/byline semantics remain untouched.

## Forward SQL provenance

`docs/sql/1561-display-name.draft.sql` at the product head has SHA256 `d7b7f163f3eab722be119763feb68130b653425ca61de903268decdd112c4cb0`. It is not in supabase/migrations; no numeric slot, including 0103, is reserved. The final PM/planner packet must reconcile the actual live applied tip, current main and other packets, allocate the next free number and bind the reviewed bytes before any production apply.

The forward transaction adds the nullable column, normalizer/constraint and authenticated session-owned setter, then changes the search/person RPC return shapes via guarded DROP/CREATE without CASCADE. Before replacement it captures exact definitions, source MD5s, owners, raw/effective ACLs with grantors/options, CREATE defaults and both dependency directions. It refuses unknown bodies, missing targets, inbound/extension dependencies and immediate pre-DROP owner/definition/ACL drift. It restores owners and the effective grant graph, strips inherited extra defaults, gives the new setter authenticated-only execution and requires default-privilege equality before commit. Profile RLS/role protection and meal/share readers are not replaced.

Source guards are not a production catalog observation. Local evidence uses cached main-through-0102 schema bytes and synthetic accounts in an owned UTF8 PostgreSQL clone. The UTF8 bootstrap, valid noncreator-owner fixture dependencies, structured-output parser and restore-address/path corrections live in separate rehearsal artifacts. They are not new application changes, production schema changes or permission to reconstruct a production baseline.

## Existing validation, with scopes kept separate

| Evidence | Actual scope | Limits |
| --- | --- | --- |
| FOCUSED-B0-VERIFIED.json | 20 distinct passing app/unit cases: 11 affected-file rerun plus 9 unchanged retained passes after the TSX/CJS harness repair | At b0a5f555; original failed logs remain. App and unit source is unchanged at 188e; only the SQL CASE parentheses differ. |
| TYPES-B0-VERIFIED.json | Next type generation and tsc --noEmit exited 0 | At b0a5f555; retained because the typed app source is unchanged. Not a production/schema check. |
| Attempt6 selected SQL logs | ACL 4/4, baseline visibility 27/27, name/share 25/25, post-schema visibility 27/27: 83 case executions with no failures/cancels/skips | Product SQL is byte-identical to 188e. Overall attempt6 FAILED during restore controls; its selected passes are retained without relabeling that lifecycle green. |
| Attempt8 RESULT / LOCAL-B0-ATTEMPT-8-VERIFIED.json | Fresh forward/catalog/locale replay; all 8 restore refusal cases; positive old-shape restore; two synthetic names preserved; account/object zeros in both DBs; PG down/data removed/env absent. Elapsed 8.857 seconds. | At 188e. Retains the 83 selected cases from attempt6 and runs ZERO new selected Node cases. One local synthetic lifecycle, not production acceptance. |

Evidence lives in `state/build/1561-display-name-20261207/`. The local attempt8 packet, result, all raw phase hashes and retained selected logs are bound there. Restore refusal cases cover wrong address, wrong path/prefix, candidate binding, function body, ACL, inbound dependency, extension ownership and default-ACL drift. Every intended refusal is followed by an intact-forward check. Positive restore compares definitions/configuration/security, owners, effective ACL graph, raw ACL entries disregarding serialization order, policies, RLS, defaults and dependency permissions. It retains the name column, normalizer/constraint and disabled setter.

The selected SQL cases cover owner set/change/clear/separate read, Unicode trimming/controls/80-code-point bound, foreign-owner denial, EN/JA partial matches, literal wildcard matching, anonymous denial/limiter and the 0094 access matrix. Public/private meal projections exclude the new field for name-on and name-off; unit DTO tests also reject an unexpected injected display_name. These are SQL/unit proofs, not browser reload or final signed-out page observations.

All earlier failed lifecycles remain immutable. No test/SQL/service run was repeated to prepare this publication update. The broader worktree audit and planner acceptance are separate verdicts, not inferred from the source author's summary.

## Release order: schema FIRST, app SECOND

1. Integrate/review the final source against current main without losing released modal/byline/access changes. Complete applicable final-head review/build/deployment gates through the agreed bounded validation strategy; this document orders no broad or uncertain long run.
2. Prepare the separately reviewed and numbered PM/planner schema packet from actual live catalog/preflight evidence. Preserve exact original RPC definitions/owners/ACLs, policies/defaults/dependencies and the guarded restoration artifact. A local cached schema is not a substitute for that live binding.
3. Apply the assigned schema transaction only under that packet's operation order. Accept exact readback of the column/normalizer/constraint/setter, changed RPC return shapes and all preserved access/owner/ACL/default contracts.
4. ONLY THEN activate/deploy the schema-dependent application. Profile selects display_name and search/person consumers expect the new return field, so deploying/merging it first can break profile/search. Draft source publication or a CI/preview build is not authorization to activate it against an unapplied schema.
5. Complete focused EN/JA synthetic-account UI acceptance: set/change/clear and reload, partial-name searches and profile headings, nonowner/anonymous boundaries, and unchanged meal/share/name-off privacy. Return exact final source/schema/deployment evidence through reviewer/planner; PM owns issue closure.

This preparation assigns no migration number, creates no production apply packet and performs no apply, live read, browser/model operation, source push or PR mutation.

## Rollback: compatible old app first; preserve entered names

A data-preserving rollback starts by deploying the compatible old application so no active consumer still requires the new RPC shapes. Then use the separately pinned/guarded restore packet to restore the exact old search/person shapes, bodies/configuration/security, owners and ACL graph from the real preflight, refusing changed address/path/candidate/body/ACL/dependency/default state.

Do NOT drop profiles.display_name or delete/backfill entered names as an automatic undo. Retain the column, trimming/length/control safeguards and normalizer; the new setter is retained but disabled to callers. The local positive restore verified two exact entered synthetic names before deletion of only its disposable accounts, and authenticated old-shape calls still worked. Raw ACL serialization order can change; equality of entries/grantors/options is required, not a fabricated byte-identical array claim.

The rehearsed local restore is not a production command. Production rollback requires the real schema/app/catalog bindings and reviewed operation order. Restoring old RPC shapes while the new app is still live is unsafe and is not an app-first deployment plan.

## Still owed before Done

Current-main integration and final source/release gates; a numbered live-bound schema packet/apply/readback; schema-first deployment; actual EN/JA browser and persisted/reload/privacy evidence; final reviewer/planner verdict. The local proof supports those next steps but does not complete the product outcome by itself.


## Search Unicode integration correction

Exactbecfe468 external review found that the search input still used the handle's UTF-16 limit. The affected actual request validator also reused normalizeHandle, so merely raising HTMLmaxLength would still reject a valid80-code-point supplementary name. PeopleSearch now admits160 UTF-16 units and socialSearchQuery validates1–80 Unicode code points. Signup/handle validation is unchanged; an overlong search is still refused. Actual input/form transport and query-boundary regressions cover a full80-character supplementary name and81 refusal. The SQL, owner/ACL/dependency/default/restore contracts and accepted local83/restore proof remain unchanged. Direct RPC whitespace/ranking and potential indexing are separate nonblocking observations; no SQL edit or replay is part of this correction.
