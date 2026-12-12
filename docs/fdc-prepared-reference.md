# Prepared-food reference eligibility

This is a selector safety rule, not a calorie estimate or a new food database.
For an as-eaten item, ordinary Foundation/SR Legacy/Survey candidates are offered
first. A Branded candidate needs affirmative as-eaten evidence (prepared/cooked/
ready-to-eat/serve/drink), not merely a small gram serving called a bowl. Native
ml-basis records classified as real drinks remain liquid references; this does
not admit ml-basis soup/sauce/yogurt as gram foods. Explicit dry/dehydrated/powder/
concentrate evidence refuses a candidate for prepared food, including ordinary
references. Raw/uncooked records refuse explicitly cooked targets, including
seared/poached/prepared/rehydrated foods. The exact cooking-method phrase "dry heat" is not dry material; a separate
dry/powder signal still refuses. Raw is still a valid as-eaten state for
uncooked fruit and salad; an ordinary classification alone proves neither state. The word "mix" alone is not
such evidence: a ready-to-eat salad mix is a prepared food. Ingredients containing
dried onions do not classify an entire ready soup as dry; ingredient lists are
not the runtime preparation-state detector. Missing proof stays ineligible.
Explicit dry/raw targets keep their separate as-packaged eligibility.

Prepared soups, cooked rice/noodle foods and mixed curry/stew dishes also have
an upper energy-density rejection fence. It is an APP policy derived from
USDA data, **not a USDA recommendation or published maximum**. For each fixed
WWEIA cohort: median + 6 * median absolute deviation, rounded UP to50kcal/100g.
The broad fence allows recipe variation while refusing a dry reference whose
weight was incorrectly treated as cooked soup. Values above it remain unknown;
the app never clamps them to the fence or emits a median as the person's food.
All existing species/component/preparation checks still apply. An isolated meat
or topping cannot represent an entire soup. Existing MEXT candidates also pass
the same per100 edible-gram density fence for these three kinds; no data-source
or Japanese identity changes are introduced.

| Kind | Official WWEIA categories | n | median | MAD | fence | observed maximum |
|---|---|---:|---:|---:|---:|---:|
| Soup |3804,3806,3808|75|55|21|200|151|
| Cooked rice/noodles |3202,3204,3402,4002,4004|398|131|22|300|289|
| Mixed dish |3002,3004,3006,3506|514|139|21|300|368|

The mixed-dish cohort includes real outliers above300; this deliberately
conservative gate can produce an unknown result for those foods. These three
cohorts are not ceilings for every edible substance, plain fat, dry grain or raw
ingredient. Explicit cooking-state evidence still enforces the as-eaten Branded
rule outside the density cohorts. Ordinary mismatches retain existing guards.

Primary sources:
- [USDA FNDDS downloads](https://www.ars.usda.gov/northeast-area/beltsville-md-bhnrc/beltsville-human-nutrition-research-center/food-surveys-research-group/docs/fndds-download-databases/).
- [2021–23 Nutrient Values workbook](https://www.ars.usda.gov/ARSUserFiles/80400530/apps/2021-2023%20FNDDS%20At%20A%20Glance%20-%20FNDDS%20Nutrient%20Values.xlsx), SHA256 `518ea282df6e9dc949cbcfff0e95d458ae479ce7b19244fd36e66457939ea77a`,2,186,108 bytes.5,431 nutrient records; units are per100g edible portion.
- [Foods and Beverages workbook](https://www.ars.usda.gov/ARSUserFiles/80400530/apps/2021-2023%20FNDDS%20At%20A%20Glance%20-%20Foods%20and%20Beverages.xlsx), SHA256 `ae7e41d348ff0c9d63199c12746c9dfa8ee1444ce2efb32b824ae191814d7d15`.
- [USDA branded documentation](https://fdc.nal.usda.gov/GBFPD_Documentation/): per100g is standardized from the manufacturer's per-serving label, not automatically a cooked-food basis.
- One official public [FDC2656858 detail read](https://api.nal.usda.gov/fdc/v1/food/2656858?api_key=DEMO_KEY); raw fixture SHA256 `e94f621e4f9d39dfa907bd73cf324b8492d8a8eaa4eb22e0fe4b1a5b7061040c`.60GRM/1Bowl,350kcal/100g, multiple dry packs. Public fixture retained verbatim. No owner record/photo was read to create it.

`scripts/fdc/read-fndds-source.py` projects the small official workbook using
stdlib XLSX/XML, no app/database/model calls. `prepared-density-evidence.json`
retains every cohort's food-code/energy pair and statistics; tests independently
recompute median/MAD/fences. Complete workbook/derivation receipts are in
`state/build/laksa-matcher-20261212/source`. No full dataset or hours-long run was
needed (bounded parse under3s).

For prepared items, rejected/no-fit selection returns existing `no_match` and
NULL nutrition if the bounded path below finds no eligible reference. The superseding Planner07:27/07:30 contract retains ONE guarded closest-record
path: same food kind and as-eaten state, with the source-backed200/300/300
cohort fences above. Other kinds are not refused solely for lacking a cohort:
an explicit universal APP rejection fence of910kcal/100g applies to all gram-
basis references.910 is permitted; values above it are refused, never clamped.
Planner14:22 supersedes the earlier900 policy: USDA SR28 NDB04001 beef tallow is902kcal/100g, so910 admits real pure fats. See [the official SR28 fats/oils table](https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/reports/sr28fg04.pdf#page=17). The general Atwater fat factor is9kcal/g;
[FAO documents general and specific factors](https://www.fao.org/4/y5022e/y5022e04.htm)
and [USDA describes general4/9/4 factors](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/).
Specific factors vary, so this is an authorized APP policy fence, not a claim
that FAO publishes an exceptionless physical maximum. Native ml references
retain their existing dimensional contract; no gram density is invented.

Eligible closest nutrition keeps its USDA reference, numerical values, day-total
contribution and existing approxUSDA EN/JA line. No new unsure badge is added.
After a closest refusal the existing search_query mechanism receives rejected
reasons and one remaining search, and may propose one distinct query. The final
search has remaining0 and passes the same closest eligibility checks; missing,
repeated or still-ineligible results stay unavailable. There is no composition
or model-estimate step after this path. Unknown provider failures still throw;
they are not converted into an unavailable result.
The initial exact sequence retains its original maximum of three queries;
the closest bare-name lookup and at most one distinct final query share the same
worker deadline; provider failures still propagate as failures. The chooser is
scripted in pure tests; no actual future laksa record/calorie outcome is claimed.

`food-reference-v14-guarded-closest` prevents old receipts certifying future prior-copy
analysis. It does NOT rewrite ready meals on read. Existing rematch/recompute
work is required, bounded to one selected meal after review. No bulk launch.
See the source-only operator proposal for one count and a guarded single job.

Summary provenance already follows the correct product path: initial
`persistAnalysis` builds structured totals from the exact p_items it passes to
the atomic writer, ignoring `named.summary`; recompute re-reads stored current
items then builds the summary before a job/source-fenced refresh. SQL does not
independently recompute the message, so the pure actual-persist test and authored
native readback test check this join. No fake claim that a model-authored summary
was the source of2,253; the planner's raw text observation is not used as proof
about every structured message. No new screen, copy or privileged RPC is added.

## Bounded one-meal correction proposal (not executed)

1. After exact-head/source review and actual deployment, root may run
   `count-prepared-old-matches.sql` ONCE, outer10s/statement5s/lock1s/read-only.
   It returns only three aggregate counts: old-version matched-meal candidates,
   known2656858 matched meals and in-flight candidates. Candidate count is not
   proof every old match is wrong, nor a count of meals already corrected.
2. Take one exact `scripts/numbers/08-snapshot.sql` for prefix `b404dbc7` through
   an outer10s read-only connection (5s statement/1s lock). Save exactly one JSON
   object EXCLUSIVELY0600 in an owned0700 private attempt directory, fsync it;
   no photo/image bytes or secret URLs are opened. Retain source/head/version,
   original full metadata and the public2656858 record hash beside the snapshot.
3. `node scripts/fdc/prepare-one-rematch.mjs SNAPSHOT NEW-PRIVATE-SQL` only
   generates a SQL file; it never connects or queues a job. It admits exactly
   this ready original one-item650g/2275kcal/laksa/2656858 case, no manual/pinned
   nutrient source, active job, active user correction, leftovers or sheet intake.
   Generated SQL locks the exact post and compares the COMPLETE snapshot shape
   before embedding the unchanged existing11-rematch.sql. It keeps old rows,
   queues exactly one existing recompute/operator-rematch job, preserves source
   history/hidden name bridge and uses the actual fenced existing writer. It
   does not invent a record, edit nutrition directly or re-run photo identify.
   Exact before-state drift refuses; repeated/unknown-ACK submission is never
   blindly repeated. The queued job uses the normal source resolver and existing
   worker deadline (nutrition cap180s, not90s); the matcher keeps its three
   searches and bounded chooser token escalation. No physical provider-send count
   is inferred from trace rows; SDK retry behavior is unchanged by this fix.
4. Root execution proposal: one generated transaction under outer10s/5s statement/
   1s lock, then observe only this registered post/job every5s up to240s, entire
   operator wall≤300s. A missing/late queue ACK is UNKNOWN; reconcile exact
   registered IDs/state before any further setter. On terminal success, verify
   exactly one current food, same name/650g/portion/media, new source other than
   2656858, current v14 receipt and≤200kcal/100g OR explicit no_match with NULL
   nutrition. Verify actual stored meal total and structured summary agree, source
   record name/unknown reason visible through existing app readers, saved-meal
   refresh and actual job terminal state. No RT session/browser, no bulk scan or
   model resubmission. Count corrected meals only from terminal readback (one or0).
5. Existing generic `reanalyse.mjs` auto-restores>50% calorie drops/known→unknown;
   do NOT blindly use that automatic outcome for this scientifically justified
   rejection of a bad record. Retain the snapshot. If outcomes violate the exact
   declared replacement/unknown contract, root assesses restoration using the
   existing13-restore path ONLY once the owned job is terminal/no live writer;
   no automatic restore/retry against a possibly running job. SQL source and
   pure generation tests are ready; runtime polling/control/cleanup binding for
   this eventual production step still requires root review. No execution or
   production count has happened in this source preparation.

The source-only native test `tests/db/prepared-summary-total.test.mjs` publishes
synthetic facts through the current real fenced analysis RPC inside a rollback
transaction and compares the stored current-food sum with the actual structured
summary. This native gate passed on run8 at exact89d; the full DB suite remains unrun. It uses no real RT account or provider. Full suite,
DB suite, final PPLX, deployment and light production readback are still owed.
