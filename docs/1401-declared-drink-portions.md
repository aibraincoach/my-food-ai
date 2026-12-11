# #1401: record-specific drink portions

The four drink-portion feature commits were rebased from the historical PR1513 stack onto main fea49c2cf4e4b87a7b0cb18ae73738a390bfefa3 for the Dec 9 ship order. Historical stacked commits were excluded. This uses #1508's existing declaredPortionsFromDetail/gramsFromDeclaredPortion and getFoodById(requireDeclaredPortions:true), not another density parser. Additive migration0110 publishes recomputed quantities and nutrition in one transaction; no applied migration is edited. No real model/USDA request, production action or measurements.

## Step 0 and paths

On the base, post-drink.ts:61 passed input.ml into gram-basis scaleNutrition. Coffee/espresso/cola tile caffeine came from hard-coded95/126/32 and a138mg large-coffee exception. IntakeSheet and parseDrinkInput repeated those figures. Those paths are removed: pins171890/171891/174852 each declare1USfl oz as29.6/29.6/30.7g. The one parser uses exact29.5735295625ml perUSfl oz.

Only items classified as drinks by the existing isDrinkItem(name, matched food_category) rule take the volume route. Soup, sauce and coffee-cake keep their existing mass path, even with an ml token. Photo analysis persist.ts:102, fresh correction matching correct.ts:144 and fresh recompute matching recompute.ts:54 used the model's mass while an explicit ml quantity could also be present. They now share resolveDrinkVolumeNutrition: the selected record's OWN declared volume portion controls mass and nutrition; native ml-basis nutrition scales ml directly without inventing mass. No declared portion means unknown mass and nutrition, even if a model supplies a gram figure. An entered correction's exact caffeine remains user input; unknown macros stay unknown. This is a deliberate policy replacement, confirmed by planner02:53: a new or renamed volume drink with no declared portion publishes unknown macros instead of failing and keeping the previous drink's macros. The existing visible unknown/incomplete state is used. Same-name edits of a known drink still rescale its existing resolved nutrition. Existing resolved data and copies keep their provenance; no historical data is rewritten.

The second reverse1:1 path was drinks-from-items.ts:51: missing ml became the gram number. It now requires explicit ml, including parenthesized observed forms, with the existing5000ml intake clamp. SearchBox no longer labels grams as ml. A fresh grams-only matched drink keeps its mass and gains fluid only through its selected record’s declared mass/volume pair (or the approved tea convention). With no pair, fluid remains unknown. At sync, retained/copy rows with a numeric selected source resolve that exact record’s declared pair too, without changing their stored quantity or nutrition. The pure stored reader never treats grams as ml.

Composer audit: /api/posts/food uses servingPortion's explicit g/ml basis; item editor's cup/piece conversions use the selected food's stated weight. Neither is changed into a volume tile. Wine and cocktails already use the same #1508 declared-portion parser and remain unchanged. Water tiles remain the person's entered water volume. The three #1342 brewed tea identities retain their separately approved convention, including photo resolution; arbitrary tea-like names cannot gain that exception.

## Captured references and figures

Only existing captures were reused. Public USDA full records171890 and171891 were captured in fleet56;174852 was captured for #1508 in USDA-MIXERS-DETAIL.json. The committed fixture retains their identities, portions and nutrient values (metadata trimmed). No new USDA request was made. Each tile pins its record identity, exact portion pair and caffeine concentration before publication; a changed/missing pair cannot back a tile. There are no uncaptured plain-tile references. A photo estimate/reference without a captured declared portion stays unknown; it receives no guessed density.

| Drink | ml | Tile caffeine mg, old → new | kcal, old ml-as-g → declared portion | Declared grams |
|---|---:|---:|---:|---:|
| Coffee | 240 | 95 → 96 | 2.400000 → 2.402148 | 240.214817 |
| Coffee large | 350 | 138 → 140 | 3.500000 → 3.503133 | 350.313275 |
| Espresso single | 30 | 63 → 64 | 2.700000 → 2.702417 | 30.026852 |
| Espresso double | 60 | 126 → 127 | 5.400000 → 5.404833 | 60.053704 |
| Cola can | 330 | 32 → 31 | 138.600000 → 143.879343 | 342.569864 |
| Cola bottle | 500 | 48 → 47 | 210.000000 → 217.999004 | 519.045248 |

Photo caffeine before display rounding uses the same concentrations: coffee240ml96→96.085927mg; espresso60ml127.2→127.313853mg; cola330ml29.7→30.831288mg (the exact figure is derived from its cited pair; tile writes round to nearest mg). Tea300ml black60/green36/oolong48mg unchanged. These are record calculations, not measurements or a causal performance claim.

## Verification and limits

1401-red-1 reproduces95 !=96 and240g becoming240ml; tea convention initially passes. 1401-tea-red-1 then catches loss of the explicit tea exception. New helper/photo/recompute/tile tests use captured or scripted responses and forbid real network requests.

1401-green-3:29/29 focused tests PASS. 1401-recompute-1:2/2 PASS. 1401-green-4:23 additional cases passed; two new recompute tests had an import-harness error, repaired and passed in recompute-1. Final1401-final-1 passes28 named cases on current sources (including all new tile/photo/recompute/tea cases and six correction scenarios), then resource monitor stops before the last unchanged files. This is NOT a full-run PASS or compiler result; all cleanup true. No unchanged restart. The already completed worker/exactness/app-name/tea cases are preserved rather than rerun. No local full typecheck/build was ordered; Vercel and reviewer pending.

Base/head rule: the broader drinks-from-items file has three unrelated alcohol fixtures failing on b285904b too (missing alcohol data; source correctly refuses unknown alcohol intake). Retain that base receipt, do not change alcohol behavior. The two assertions that required grams fallback are updated to require no inferred volume. No overall suite PASS is claimed.

No browser, measurement collection, live USDA/model, database or production proof. No backfill: hydration reads stored intake_logs, so existing derived hydration/caffeine links do not change on read. They are regenerated by markReady/resync or copy; grams-only items supply fluid only when a fresh match resolved its record’s declared pair, and a past day's totals can shift at that point. Search and edit-sheet projection stop showing guessed volume immediately. Review and planner judgment are required; this does not authorize a merge.

Post-review scope check1401-scope-1:12/12 PASS on the narrowed sources,192MiB (lowered from256), strict fresh start<1.0 (observed0.88), one file/one worker/nice19/core0/sharedlock, cleanuptrue. Includes existing non-drink classifier cases and actual photo persistence/captured-tile/tea tests. Old9ad8fdbf exact-head VercelSUCCESS; new head requires new Vercel/re-review.

Re-review matcher fix: ml-basis candidate eligibility itself now uses the SAME isDrinkItem(name, candidate.foodCategory) classifier in matchFood, before the model can select it. Boolean allowVolume is not sufficient: a soup/sauce/yogurt candidate with ml basis is excluded and its gram-basis peer remains; a record-classified milk drink may still use ml without a name-only guess.1401-match-red-1 reproduced candidates99+100 where only100 was valid.1401-match-green-1:15/15PASS (matcher plus full declared-density cases),192MiB/strictstart0.72/sharedlock/oneworker/cleanuptrue. No measurement, provider request, DB or production.

Nutrition certificates advance from food-reference-v11-hotpot-mext to food-reference-v12-declared-drink. Older automatic-prior certificates no longer certify fresh resolution; stored historical facts and own copies are not backfilled or rewritten. USDA raw search/detail cache formats are unchanged.


## Dec 9 recompute quantity correction

Recompute previously scaled a330ml cola to342.569864g of nutrition but retained330g on the item. A subsequent gram edit could apply the density twice. Fresh matched drink quantities (including null mass for native-ml records and undeclared density) now travel with nutrition through persist_recomputed_quantities. The service-only writer locks post then running recompute job, checks ownership and the complete current item/quantity snapshot, and writes both tables in one transaction. Changed revisions fail with PT409; any invalid nutrition rolls the quantity back. Retained non-drink paths keep their existing write behavior. Same-name entered volume corrections scale the stored mass by the same volume ratio as nutrition.

Prepared regression coverage includes actual recompute followed by gram and volume edits for declared cola, unknown density and native-ml records; grams-only fluid from the selected pair; SQL rollback on failed nutrition, stale quantities/revisions/jobs and service-only access. These Dec9 checks are authored but unexecuted while the parent serial full-suite run is active. Historical passing receipts above do not certify this integrated head.

## Historical drink recompute operator (Dec10 source candidate)

This tool implements the count/snapshot/write/readback/restore flow without matching, models, images, USDA requests or a worker run. It imports the existing declared-portion parser, nutrient scaling and drink classifier. It reads only the retained `fdc-detail-v2` cache with current declared-portion format, numeric identity, exact stored record description/data type, and an actual volume/weight pair. It never requests a missing record. A mass-only drink stays unchanged. Native ml-basis and packaged records are preserved; grams scaling never erases their known values. The exact retained-total parser accepts bare ml or the established g(ml) form, including fractions, but not package text; integer intake rounding stays unchanged.

Run from repository root with existing dependencies and an explicitly supplied operator-owned PG connection environment (`psql` installed). PGHOST/PGPORT/PGDATABASE/PGUSER must all be explicit; no default database or implicit owner password file is used. Only named PG fields and PATH/LANG reach psql; PGPASSFILE defaults to/dev/null, PGSSLMODE defaults to require (local native fixture may explicitly select disable). Credentials are never command arguments or printed. Do not load an owner's environment implicitly. Outputs must be new absolute task-private paths; directories are exclusive0700, files exclusive0600. Source loading uses the existing server-only marker loader:

```
node --import ./scripts/lib/server-only.mjs --import tsx scripts/drink-recompute/cli.ts count /TASK/PRIVATE/count-1
```

Count is repeatable-read/read-only, statement15s, transport20s,16MiB captured limit, at most500 ready meals and100 changed items. A larger population refuses with the read-only ready-meal count retained in `count.private.json`; it does not silently return a partial population. `plan.private.json` is the private affected-row snapshot; `report.private.json` includes excluded reasons, full before/after quantities/nutrition, largest energy changes and up to5 coffee/espresso/cola/alcohol samples where present. Missing references remain explicit exclusions. No production count has been performed. Send actual count/largest changes to the planner before any production write; absence of a suitable category is not fabricated coverage.

Only after the planner has reviewed that exact plan, an operator can supply its reported SHA:

```
node --import ./scripts/lib/server-only.mjs --import tsx scripts/drink-recompute/cli.ts apply /TASK/PRIVATE/count-1/plan.private.json REVIEWED_PLAN_SHA /TASK/PRIVATE/apply-1
```

The SHA is an explicit operator confirmation, not a claim of machine-verified planner authorization. This source task authorizes no production command. Apply is one bounded transaction: lock affected posts in ID order, jobs, items, nutrition and intake; refuse active jobs or any complete snapshot drift. Create a transaction-local running recompute job, call existing0110 `persist_recomputed_quantities` (which calls `write_item_nutrition`), synchronously call existing `sync_item_drinks`, then delete the ephemeral job before commit. No queued job, post-status transition, hidden asynchronous rerun, card regeneration or provider is launched. Full post/item/nutrition/cache/comment/intake after-state must match before commit; a conflict rolls back every meal. User correction comments, user items, supersedes/pins, GTIN/package refs, copied resolutions, leftovers, sheet drinks, missing nutrition, missing stored zones, missing/misaligned intake links and mass-only items are excluded. Existing cache provenance/resolution and all unaffected rows are preserved. Only the changed links are reprojected; other recorded links remain as stored.

Readback includes every affected meal plus before/after totals for affected owner/local-day/zone combinations, over all ready/nondeleted meals and visible intake on those days. Nutrient totals explicitly report stored known sums and unknown-row counts; they do not claim a new nutrition UI rendering or consumed-leftover display proof. Intake totals retain unknown amounts. Existing stored card image objects remain unchanged; whether regenerated images are required must be selected separately before product closure.

Guarded restore is authored, not selected or executed:

```
node --import ./scripts/lib/server-only.mjs --import tsx scripts/drink-recompute/cli.ts restore /TASK/PRIVATE/count-1/plan.private.json REVIEWED_PLAN_SHA /TASK/PRIVATE/restore-1
```

Restore requires the exact recomputed full state, reverses the same quantities/nutrition/intake through0110 and sync, and verifies the full original state before commit. Any later correction, changed source cache, job, post, link or other drift refuses. SQL numeric JSON beyond JavaScript's exact round-trip precision may cause conservative snapshot refusal; it must not be worked around by weakening equality. DB success followed by lost host output is UNKNOWN: inspect private captures, never blindly retry. Local refusals before psql starts are instead BEFORE_TRANSPORT, with a fixed allowlisted errorCode in FAILED.json; no private connection, plan content or raw filesystem/provider error is echoed. A transport start failure is distinguished from a process that may already have committed. Count failures remain READ_ONLY. Relative input/output paths refuse before any output directory is created. Plan hashing sorts keys by deterministic code-unit order and matches JSON omission/null rules, independent of the host locale; count and apply must use this same operator version. SQL15s/psql20s are bounds, not a claim of independent DB/session closure; native proof must measure actual closure.

## Disposable native gate proposed, not run

Use a fresh owned local stack with the actual ordered migrations through0110, actual `post_work_matches`, the private nutrition writer and `sync_item_drinks`. No production credentials. Seed model coffee, espresso, cola, alcohol with retained canonical declared pairs, an unaffected food and mass-only/user/corrected/pinned/package/leftover/sheet controls; include two same-owner days and another owner. Count must snapshot privately with expected exclusions. Apply actual generated SQL; verify quantity+n14 nutrition fields, intake, both day readbacks, no remaining ephemeral jobs and no changed non-target rows. Restore actual generated SQL and assert exact original rows. Inject a stale nutrition/comment/link/post/job/cache conflict and prove transaction rollback, plus invalid pair/missing record and one late SQL error. Require zero owned sessions/processes and exact stack cleanup, capture first failure and rollback/cleanup separately. Propose whole120/main90/cleanup30 with SQL15/transport20 each; select a concrete subset that fits before runtime, never automatically chain retries. Root coordinates actual source review/native/full-suite/release.

Scripted tests cover declared density, no mass-to-volume guess, correction/pin/measured/package/leftover preservation, identity/pair failures, bounds, SQL fence ordering/restore path, SQL literal encoding, private output and approval refusal before transport. Fake psql tests exercise CLI artifacts only; they are not SQL/RLS/transaction proof. No DB, production, provider, model, browser or full build has run for this candidate.


## Bounded keyset operator pages (Dec11)

Count one page with `count /absolute/private/count1 - 500`, or resume with `count /absolute/private/count2 LAST_UUID 500`. The optional page size is1–500; reduce it when a dense page exceeds the unchanged100-change cap. The global ready-meal count is informational, not a reason to discard a bounded page. UUID cursor validation precedes transport; SQL selects ready/nondeleted posts strictly after that UUID, in ID order. Each page is a separate read-only repeatable-read snapshot, not one frozen snapshot of the whole changing production population.

Count receipts and the digest-bound plan record input cursor, page limit, selected count, last ID and completion. A page is complete only when selected count is less than its limit; an exactly full last page requires one final empty page. Keep all pages, including pages with zero changes. Apply each exact plan to a new private output directory through the existing guarded transaction; it retains its plan and page receipt with RESULT.json. A refused or unknown page stops the sequence; do not advance or automatically retry it. Earlier pages remain separately committed and can be restored individually with their original plans. A refused planning page has not advanced the cursor.

After every page has a successful apply receipt, run `scripts/drink-recompute/report.ts /absolute/private/summary /absolute/private/apply1 /absolute/private/apply2 ...` in order. It verifies matching plan digests, exact cursor continuity, successful apply and a terminal short page before reporting summed selected/changed/excluded counts. A skipped, duplicate, failed or unfinished chain refuses. The final report describes a cursor traversal across page snapshots; newly inserted lower IDs or changes behind a completed cursor require a separate new pass, not a false claim of a transaction-wide population snapshot. Daily totals remain concurrent observations, not an exclusive causal delta. All100-change/500-snapshot/16MiB transport/15s statement/1s lock/transaction caps remain.
