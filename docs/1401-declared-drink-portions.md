# #1401: record-specific drink portions

The four drink-portion feature commits were rebased from the historical PR1513 stack onto main fea49c2cf4e4b87a7b0cb18ae73738a390bfefa3 for the Dec 9 ship order. Historical stacked commits were excluded. This uses #1508's existing declaredPortionsFromDetail/gramsFromDeclaredPortion and getFoodById(requireDeclaredPortions:true), not another density parser. Additive migration0109 publishes recomputed quantities and nutrition in one transaction; no applied migration is edited. No real model/USDA request, production action or measurements.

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

Nutrition certificate advances from fdc-reference-v9 to v10 because drink resolution semantics changed. Under the no-legacy rule, an old certificate no longer certifies a prior for fresh analysis; the next analysis resolves it under current policy. This is not a backfill or rewrite of stored nutrition or hydration links. Existing own copies retain their original data/provenance, but v9 cannot certify a fresh prior. This version also invalidates other v9 prior certificates (one shared matcher policy), not the raw USDA search/detail cache format.1401-version-red-1 catches the old certificate still being current; version-green-1:4/4PASS,192MiB/strictstart0.84/cleanuptrue.


## Dec 9 recompute quantity correction

Recompute previously scaled a330ml cola to342.569864g of nutrition but retained330g on the item. A subsequent gram edit could apply the density twice. Fresh matched drink quantities (including null mass for native-ml records and undeclared density) now travel with nutrition through persist_recomputed_quantities. The service-only writer locks post then running recompute job, checks ownership and the complete current item/quantity snapshot, and writes both tables in one transaction. Changed revisions fail with PT409; any invalid nutrition rolls the quantity back. Retained non-drink paths keep their existing write behavior. Same-name entered volume corrections scale the stored mass by the same volume ratio as nutrition.

Prepared regression coverage includes actual recompute followed by gram and volume edits for declared cola, unknown density and native-ml records; grams-only fluid from the selected pair; SQL rollback on failed nutrition, stale quantities/revisions/jobs and service-only access. These Dec9 checks are authored but unexecuted while the parent serial full-suite run is active. Historical passing receipts above do not certify this integrated head.
