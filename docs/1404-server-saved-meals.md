# Server-built saved meals (#1404)

## Interim visibility limitation — observed locally

The held copy_owned_saved_meal SQL (pinned by 0087) still trusts legacy saved JSON source=sheet. publish_copy_operation commits a ready copy and those intake rows **before** this server request can delete them and derive intake again. A concurrent reader can see or count unchecked rows from that commit until service deletion/repair completes. A test deliberately read the copied intake in that interval and observed forged caffeine7, then observed corrected item-derived60 after repair. Same-request repair before the HTTP response does not hide this interval. A database outage can extend it until resync succeeds. This packet does not claim an atomic reader guarantee; #1524 owns the later SQL fix, per PM pin ccf87f80. The exact limitation goes back to the planner for judgment.

## App behavior and base

Built from main e09d79ec1d1ed6f968dd83cf3b1ce4888968d2b5. saved.ts and its saved/log-again route callers were byte-identical to held1513/1519, confirmed before editing. No held SQL writer was rewritten.

Creation reads the owned ready source meal and validated current item nutrition through the service client, and builds its own snapshot. It accepts only the source identity from the route, never items/drinks JSON. New drink snapshots carry item-derived provenance. Service UPDATE handles rename with the authenticated owner filter. The client/session no longer INSERTs or UPDATEs saved_meals; its SELECT and DELETE remain.

The source uniqueness index is partial, so a PostgREST conflict-target upsert cannot infer it. The writer reads the existing owned source, updates or inserts, and handles one concurrent unique-source creator by updating the same owned source. It never retries another schema or format.

On logging an existing saved meal, the request deletes copied sheet intake and calls the existing syncItemDrinks writer on the copied validated item nutrition. Old snapshot data remains usable after source deletion; provenance becomes item-derived, retaining the stored nutrient amount (including caffeine). If repair fails, the request returns the existing visible copySaveFailed error, marks the copy failed, and uses the existing enqueueRetry path with recompute/drink_sync plus a saved-copy repair marker. That worker branch clears sheet rows before the existing markReady/resync path, without another nutrition/model resolution. Card-render failure remains separate and optional. If the database cannot persist the failure or resync request, the HTTP failure is still visible; this is not a claim that an unavailable database can persist a queue receipt.

## Policy-only migration 0093

0093 is PM-reserved (pin ccf87f80). It refuses an unexpected starting policy set, replaces saved_meals_owner FOR ALL with owner SELECT and DELETE, and changes no table grants or functions. The app ships first and works under either policy state. Production application is **not authorized**: a separate PM order and RT approval, policy snapshot, read-back and restore are required. This file was applied only to a disposable local clone, then rolled back. The rollback recreates the reviewed original FOR ALL policy; compare it with the apply-time policy snapshot before any future production operation.

Suggested future read-only snapshot/read-back: select policyname,cmd,roles,qual,with_check from pg_policies where schemaname='public' and tablename='saved_meals' order by policyname. No production query was made here.

## Evidence

- Focused red3: session-RPC save path, unchecked sheet authority, and swallowed repair failure reproduced on base. Green3 passed after the app change.
- Actual local PostgreSQL/PostgREST API proof passed with the original owner policy and with0093 applied: service saving and logging-again work both ways, raw owner INSERT is42501, raw owner UPDATE changes zero rows, SELECT/DELETE still work, cross-owner read is empty. A saved meal still logs after its original source is deleted. Relevant SQL function hashes are identical before/after migration. Rollback restores the original owner write behavior.
- The API proof uses actual source/item/nutrition readers and intake sync, service and signed-in HTTP clients. It stubs optional card rendering and capture-zone decoration; it does not start Next.js or a browser. Model/USDA/network external to loopback are unused. The raw copy counterexample uses the same forged sheet7/300ml shape as SHEET-WRITER-COUNTEREXAMPLE.json.
- Focused worker test executes the saved-copy branch and confirms clear → existing markReady → refresh without food resolution. Retry-failure test confirms the person gets a rejection and the copy is marked for resync.
- Resource limits: shared lock, nice19/core0, one worker,192MiB test heap; isolated local PostgreSQL16MiB shared buffers, pool1,90-second cap; complete API proof finished in about five seconds. The clone was removed, PostgREST/gateway stopped, owned PostgreSQL stopped; cleanup confirmed. No production, model/USDA calls or timed measurement collection. Vercel is the full build gate; reviewer/planner judgment remains required.

## Reviewer findings and follow-up

The owned source is now read before checking readiness, preserving the existing still-analysing message/HTTP409 for a queued meal instead of reporting it missing. The actual Try again route retains the saved-copy drink_sync repair marker and binds owner_id to the authenticated user, so a failed repair retry clears sheet authority again. Both defects were reproduced red before the fix; all six focused writer/repair/retry checks pass afterward.

Two stack findings require planner judgment before release: main's tile writer currently stores volume as `N g`; the held #1518 removes grams-to-ml inference. Combining it with this PR's removal of saved sheet authority would leave those legacy tile snapshots without explicit volume and therefore without derived intake. This packet does not invent density or rewrite the held tile writer. Also this server snapshot uses the current validated nutrition reader's selected fields; it does not carry held record_description/record_data_type or resolution metadata, whereas later SQL snapshot writers carry full row metadata. Those future formats require alignment before the held source writers release. The local proof covers current-main fields and explicit300ml fixture, not the combined1518/0090 stack. PR1515 paging will need a reviewed textual rebase of neighboring saved.ts changes.
