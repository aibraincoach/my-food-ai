# Prepared-food reference eligibility

A cooked food must not inherit the energy density of a dry packaged ingredient.
The selector checks food identity, preparation state, nutrient units and energy
per edible gram before it offers a reference to the chooser. For prepared targets, exact and closest
selection use the same positive preparation-state check. A bowl or plate in the
target portion is not evidence about how the reference was prepared.

Compatible Foundation, Survey (FNDDS) and SR Legacy records are offered before
Branded records. The current hard ordinary pool can omit a usable Branded record
when the chooser rejects all ordinary candidates; this is a recall limitation,
not a guarantee that every eligible record type was tried. Branded foods need
record-owned preparation evidence, rather than a small gram serving called a
bowl. A native milliliter reference stays a liquid reference: no mass/volume
density is invented for soup, sauce or yogurt.

Explicit raw, dry, dehydrated, powder, concentrate and future-preparation states
cannot stand for a prepared target. Ready-to-eat salad mix and records already
prepared with water, reconstituted or rehydrated can describe consumed food.
Dry heat, dry roasting and dry aging are processes rather than dry-material
proof. Served dish styles such as dry curry and wantan mee (dry) keep their
dish cohorts; explicitly instant dry noodles and curry powder remain packaged
material. Condensed soup must actually be reconstituted for a prepared target;
an explicitly condensed target keeps its own packaged state. A separate dry
material qualifier still refuses. Raw produce can be eaten raw. Explicitly dry/raw targets retain
their own state requirements. Ingredient lists do not classify a whole dish.

## Density fences

These are APP rejection fences derived from USDA cohorts, not USDA-published
maxima or calorie estimates. The derivation is median + 6 times median absolute
deviation, rounded up to 50 kcal per 100 g. Other food kinds do not inherit a
cohort merely because their names contain an ingredient word. Rice flour, rice
bran oil, plain cereal, pasta sauce, stew meat, dry snacks, soup dumplings and
soup buns and rice-cereal confections are not cooked-rice or soup cohorts. Cooked cereal and rice/stew in
sauce retain their relevant cohorts. Dumpling soup is still soup.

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

The mixed-dish cohort includes observed records above 300. The conservative
fence refuses those references; it does not prove the records are incorrect.
Every gram-based reference also has a universal APP fence of 910 kcal per 100 g.
This admits USDA SR28 beef tallow (NDB04001) at 902, while refusing values above
910. The [SR28 fats and oils table](https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/reports/sr28fg04.pdf#page=17)
is the source for that control. The general Atwater fat factor of 9 kcal/g is
not an exceptionless physical upper bound: see [FAO energy factors](https://www.fao.org/4/y5022e/y5022e04.htm)
and [USDA Foundation documentation](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/).
Missing or unsupported energy units cannot certify a reference as below a fence.
Existing MEXT records use the same converted-energy checks without changing their
Japanese identity or adding a data source.

The source reader scripts/fdc/read-fndds-source.py parses the official workbooks.
The checked-in prepared-density-evidence.json retains the exact food-code/energy
pairs used in the table; tests independently recompute each statistic. Runtime
selection does not load the workbook or emit a cohort median as a meal estimate.

## Search and disclosed estimate

The initial exact sequence permits at most three queries. Its closest USDA path
retains a compatible same-kind/state record, its numeric nutrition, and the
existing EN/JA closest-USDA explanation. If that path refuses, the existing
search-query mechanism can propose one distinct final query. Missing/repeated
queries do not trigger another search. That final search uses the same closest
eligibility gates and cannot start another closest/composition chain.

If no reference passes, the existing model estimate follows, with the existing
model-estimate note. The prompt defines its nutrition as per 100 g as eaten.
Its free-text basis is disclosure, not a database record: missing preparation
words or different basis wording do not reject the estimate. The target food
still chooses the cohort energy ceiling, and the universal energy check applies.
These are plausibility checks, not independent verification of model nutrients.
USDA records retain all their identity and candidate-owned preparation checks.
Zero-energy food is refused under the existing energyFits rule. A missing or
implausible estimate is asked for again once. Numbers are never clipped. Two
completed estimate attempts may use up to four transport calls because the
existing incomplete-output token escalation is retained. All searches and calls
share the worker's nutrition deadline; there is no promise that an arbitrarily
slow provider will finish within it. Exhaustion stays a retryable budget error.

The model supplies drink kind and caffeine; names alone do not invent them.
Non-food returns the existing not_food reason. A coffee/tea estimate without
usable caffeine retains no_caffeine and its category. Persistent invalid food
estimates use the existing no_estimate note. Provider and malformed-response
failures still propagate. No refusal silently publishes zero or loses its note.
Unknown-portion nutrition keeps its estimate basis while its consumed amounts
remain unknown; milliliters are never assumed to be grams.

## Version and one-meal correction

food-reference-v15-main-components prevents old certificates from authorizing
future prior-copy analysis. Ready meals are not automatically rewritten on read.
Existing recompute work is needed to correct an old meal; no bulk job is added.

The bounded operator consists of count-prepared-old-matches.sql and
prepare-one-rematch.mjs. The count is a single read-only aggregate with SQL statement and lock
bounds of 5 seconds and 1 second. Its caller applies the outer 10-second bound. It reports old-version
candidates, the known bad reference count, and inflight candidates. A candidate
count is not a count of incorrect or corrected meals.

The generator reads one private snapshot and writes SQL; it never connects or
submits work. It admits the registered one-item 650 g laksa case only, excludes
manual/pinned facts and active writers, locks the post, and checks the complete
snapshot before queuing one existing recompute job. Jobs sort by creation time
and ID, and saved meals sort by ID in both reads. The CLI embeds the original
JSON text so numeric fields retain their exact values. Programmatic callers
should also pass the original JSON text if the snapshot contains values that
JavaScript numbers cannot represent exactly.

The generated transaction preserves history and does not edit nutrition
directly or rerun photo identification. Unknown ACKs
must be reconciled by registered IDs rather than retried blindly.

A successful correction needs terminal readback of the stored food, source,
matcher version, portion, meal total and structured summary, with the applicable
closest/model-estimate note. A note or a fixture outcome alone is not evidence
that the live meal has changed. Existing rollback is considered only after the
owned job is terminal; never race a live writer with a restore.

Initial publication builds structured totals from the exact items passed to the
atomic writer. Recompute rereads stored current items before its fenced summary
refresh. The native prepared-summary test compares those stored values inside a
rollback transaction. Offline fixtures and source review do not replace native
or production verification.

## Main calorie components (v15)

A soup category alone cannot certify a whole dish: the first live guarded rematch
selected Soup, rice for laksa and returned331.5kcal. The closest chooser now names
every target ingredient supplying about a fifth or more of the dish calories,
with one to three components. Code requires every component as whole words in
the selected record description or aliases, with narrow plural alternatives.
Missing/empty/excess components refuse the record. A single-ingredient food may
name one component. Both closest searches use this gate; the second search cannot
bypass it through the exact chooser. Failure proceeds to the disclosed estimate.

The estimate prompt and request no longer expose any ceiling. The same silent
energy checks and one re-ask remain; no number is clipped or tuned to a sample.
The count script changes only its version literal. No migration, RPC or mutation
SQL changes; planner waived test:db for this read-only hand-run aggregate edit.

The stored summary field named unavailable is source-reference context used by
gapSentence, not a list of foods excluded from totals. A numeric FDC reference
does not generate an unavailable sentence. The real331.5 summary has all four
core totals and no missing fields; it renders its closest-record note without an
unavailable-food claim. A regression exercises the actual EN/JA formatter.

The PM-approved next one-meal operator admits only the now-reviewed331.5kcal
and2709146 state, retaining all other snapshot/portion/owner guards. It remains
unexecuted for v15; production must serve the reviewed merge first.
