# Cocktail reference review — 2026-12-01

Pinned USDA references are reviewed choices, not automated candidate selections. Runtime recipes perform detail reads by these exact ids; no search or model chooses an ingredient. Known captions override photo identification.

## Per-ingredient energy comparison

USDA kcal/100ml = kcal/100g × declared grams per fl oz / 29.5735295625. Relative difference = abs(USDA − published)/published ×100. All figures below are per100ml. Passing this energy tolerance does not establish equality of alcohol, sugar, or other nutrients; the adopted whole-drink alcohol check is recorded below; each stand-in stays visibly labelled as an approximation. Generic triple sec uses Cointreau as an explicit representative, not a claim about every brand. Published direct energy declarations are used, so no alcohol/sugar estimation formula is needed.

|Ingredient|USDA id; kcal/100g; g/fl oz|USDA kcal/100ml|Published kcal/100ml|Difference|Decision and source|
|---|---|---:|---:|---:|---|
|Triple sec / Cointreau|2710623; 279; 30|283.02|309|8.41%|PASS; [Cointreau L’Unique (representative orange triple-sec)](https://www.cointreau.com/fr/fr/faq)|
|Crème de cassis|2710623; 279; 30|283.02|289|2.07%|PASS; [Bardinet Dijon 15%, manufacturer sheet dated2016-06-08](https://www.eurodistribution.fr/eurodis/fiches-techniques/1Y00-35106.pdf)|
|Champagne|2710687; 75; 30|76.08|75|1.44%|PASS; [Moët Brut Impérial, producer-supplied specification](https://onlineshop.wedl.com/dta.php/vendfiles/wedl/prodspecs/de/051078.pdf)|
|Prosecco|2710687; 75; 30|76.08|68|11.88%|PASS; [Mionetto DOC Extra Dry](https://e-label.henkell-freixenet.com/global/en-en/109481.html)|
|Citron vodka|174818; 231; 27.8|217.15|221|1.74%|PASS; [Absolut Citron40%](https://www.pernod-ricard.com/en/brands/absolut)|
|Cognac|174815; 231; 27.8|217.15|224|3.06%|PASS; [Rémy Martin VSOP40%](https://www.remymartin.com/en-uk/collection/vsop/)|
|Sweet red vermouth|173176; 160; 29.5|159.60|145|10.07%|PASS; [Martini Rosso15%,87kcal/60ml ×100](https://www.bacardilimited.com/nutrition/martini?brand_locale=en-GL)|

Campari and dry vermouth remain unknown: no reviewed compatible portioned record meeting the approved comparison. Mint has no verified sprig weight; lime has no verified wedge weight. Ginger beer uses the explicitly labelled generic ginger-ale stand-in after the final PM-funded check below; no branded ginger-beer reference was guessed. Cola is now pinned to the reviewed regular generic record174852 after the funded supplement. These unavailable items remain in the meal; known ingredients are summed.

Sweet wine173176 is the PM-reviewed tie-break between2710692 (FNDDS) and173176 (SR Legacy), choosing SR Legacy for its numeric portion format. Its explicit1fl oz/29.5g pair and160kcal/100g pass the energy-only check against Martini Rosso145kcal/100ml, but the final ruling keeps sweet vermouth UNKNOWN: the Campari recipes cannot support a complete alcohol comparison. No ambiguous automated choice was made.

## Declared units

US customary: fl oz29.5735295625ml; tbsp14.78676478125ml; cup236.5882365ml; tsp4.92892159375ml. These convert volume units only; grams always come from the selected record’s own declared weight. Sources: [NIST SP811 B.8](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8) and [SP811 conversion tables](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication811e1995.pdf). No rounded metric cooking measures or ml=g assumption.

## Ingredient pins

|Ingredient|Record id and name|Verified portion|Status|
|---|---|---|---|
|Tequila|2710705 Tequila|1 fl oz = 28g; 1 fl oz (no ice)|Known|
|Gin|2710702 Gin|1 fl oz = 28g; 1 fl oz (no ice)|Known|
|Vodka|174818 Alcoholic beverage, distilled, vodka, 80 proof|1 fl oz = 27.8g; undetermined: fl oz|Known|
|White rum|174817 Alcoholic beverage, distilled, rum, 80 proof|1 fl oz = 27.8g; undetermined: fl oz|Known|
|Whisky|2710700 Whiskey|1 fl oz = 28g; 1 fl oz (no ice)|Known|
|Bourbon whiskey|2710700 Whiskey|1 fl oz = 28g; 1 fl oz (no ice)|Known|
|Lime juice|168156 Lime juice, raw|1 fl oz = 30.8g; undetermined: fl oz|Known|
|Lemon juice|167747 Lemon juice, raw|1 fl oz = 30.5g; undetermined: fl oz|Known|
|Cranberry juice|2709324 Cranberry juice, 100%, not a blend|1 fl oz = 31g; 1 fl oz (no ice)|Known|
|Orange juice|2709186 Orange juice, 100%, NFS|1 fl oz = 31g; 1 fl oz (no ice)|Known|
|Coffee liqueur|175097 Alcoholic beverage, liqueur, coffee, 53 proof|1 fl oz = 34.8g; undetermined: fl oz|Known|
|Dry white wine|174837 Alcoholic beverage, wine, table, white|1 fl oz = 29.4g; undetermined: fl oz|Known|
|Tonic water|171869 Beverages, carbonated, tonic water|1 fl oz = 30.5g; undetermined: fl oz|Known|
|Soda water|174842 Beverages, carbonated, club soda|1 fl oz = 29.6g; undetermined: fl oz|Known|
|White cane sugar|746784 Sugars, granulated|1 tsp = 4g; teaspoon|Known|
|Sugar syrup|2710278 Simple syrup|1 tbsp = 20g; 1 tablespoon|Known|
|Ginger beer|174846 Beverages, carbonated, ginger ale|1 fl oz =30.5g; undetermined: fl oz|Approximation|
|Cola|174852 Beverages, carbonated, cola, regular|1 fl oz = 30.7g; undetermined: fl oz|Known|
|Dry vermouth|—|—|UNKNOWN: No compatible portioned reference was established in the bounded public USDA check.|
|Sweet red vermouth|173176 reviewed but rejected|1 fl oz = 29.5g; undetermined: fl oz|UNKNOWN under final ruling B|
|Campari|—|—|UNKNOWN: No compatible portioned reference was established in the bounded public USDA check.|
|Mint|—|—|UNKNOWN: No verified declared sprig weight.|
|Lime|—|—|UNKNOWN: No verified declared wedge weight; a whole fruit is not a wedge.|
|Triple sec|2710623 Liqueur|1 fl oz = 30g; 1 fl oz (no ice)|Approximation|
|Cointreau|2710623 Liqueur|1 fl oz = 30g; 1 fl oz (no ice)|Approximation|
|Crème de cassis|2710623 Liqueur|1 fl oz = 30g; 1 fl oz (no ice)|Approximation|
|Prosecco|2710687 Wine, sparkling|1 fl oz = 30g; 1 fl oz|Approximation|
|Champagne|2710687 Wine, sparkling|1 fl oz = 30g; 1 fl oz|Approximation|
|Citron vodka|174818 Alcoholic beverage, distilled, vodka, 80 proof|1 fl oz = 27.8g; undetermined: fl oz|Approximation|
|Cognac|174815 Alcoholic beverage, distilled, all (gin, rum, vodka, whiskey) 80 proof|1 fl oz = 27.8g; undetermined: fl oz|Approximation|

All USDA record/portion checks and published-page checks dated2026-12-01. Public API total105 requests:97 initial,5 funded cola/ginger-beer search requests and3 explicitly funded final ginger-ale requests. The105 ceiling is closed; no additional USDA calls. Candidate/portion evidence is not model-choice accuracy. No real model or app database calls.

## Cache and parser

FNDDS full quantity descriptors accept only explicit volume units and optional exact(no ice). Iced, unspecified, glass, shot, jigger and bottle descriptors are rejected. Existing fdc-detail-v2 envelopes gain a declaredPortionFormat2 stamp; required-portion readers refresh an older extraction once through the existing detail/cache path. No SQL, writer redefinition, or alternate cache.

## All16 recipe coverage

Known includes visibly approximated references. An unspecified zero-calorie soda top-up is not assigned a volume.

|Recipe|Ingredients with known or approximate nutrition|Unavailable ingredient|
|---|---|---|
|Margarita|Tequila, Triple sec, Lime juice|None|
|Negroni|Gin|Campari, Sweet red vermouth|
|Dry Martini|Gin|Dry vermouth|
|Cosmopolitan|Citron vodka, Cointreau, Lime juice, Cranberry juice|None|
|Moscow Mule|Vodka, Ginger beer, Lime juice|None|
|Cuba Libre|White rum, Cola, Lime juice|None|
|Mimosa|Orange juice, Prosecco|None|
|Boulevardier|Bourbon whiskey|Campari, Sweet red vermouth|
|French 75|Gin, Lemon juice, Sugar syrup, Champagne|None|
|White Lady|Gin, Triple sec, Lemon juice|None|
|Sidecar|Cognac, Triple sec, Lemon juice|None|
|Kir|Dry white wine, Crème de cassis|None|
|Black Russian|Vodka, Coffee liqueur|None|
|Mojito|White rum, Lime juice, White cane sugar, Soda water|Mint|
|Whisky Highball|Whisky, Soda water|None|
|Gin and Tonic|Gin, Tonic water|Lime|

## Per-ingredient alcohol comparison and final ruling

PM ruling B, plan516af621: each stand-in must pass its own energy comparison AND every standard-amount recipe using it must pass the whole-drink alcohol comparison within20%. The ingredient alcohol differences below remain disclosed; they are not an ingredient-level rejection rule under B. Sweet vermouth remains unavailable regardless of its energy result.

|Ingredient|USDA id|USDA alcohol g/100g|Declared g/fl oz|USDA alcohol g/100ml|Published ABV|Published alcohol g/100ml|Difference|Within20%?|Source|
|---|---|---:|---:|---:|---:|---:|---:|---|---|
|Triple sec / Cointreau|2710623|21|30|21.303|40%|31.560|32.50%|NO|[Published label/specification](https://www.cointreau.com/fr/fr/faq)|
|Crème de cassis|2710623|21|30|21.303|15%|11.835|80.00%|NO|[Published label/specification](https://www.eurodistribution.fr/eurodis/fiches-techniques/1Y00-35106.pdf)|
|Champagne|2710687|9.5|30|9.637|12.5%|9.863|2.29%|YES|[Published label/specification](https://onlineshop.wedl.com/dta.php/vendfiles/wedl/prodspecs/de/051078.pdf)|
|Prosecco|2710687|9.5|30|9.637|11%|8.679|11.04%|YES|[Published label/specification](https://it.mionetto.com/en/products/luxury-collection/prosecco-doc-treviso-extra-dry-3)|
|Citron vodka|174818|33.4|27.8|31.397|40%|31.560|0.52%|YES|[Published label/specification](https://www.pernod-ricard.com/en/brands/absolut)|
|Cognac|174815|33.4|27.8|31.397|40%|31.560|0.52%|YES|[Published label/specification](https://www.remymartin.com/en-uk/collection/vsop/)|
|Sweet red vermouth|173176|15.3|29.5|15.262|15%|11.835|28.96%|NO|[Published label/specification](https://www.bacardilimited.com/nutrition/martini?brand_locale=en-GL)|

If a person changes a stand-in’s amount, its per-ingredient alcohol error carries through: Triple sec/Cointreau about−32.5%, cassis about+80%, with the existing visible approximation label retained. The standard-amount whole-drink tolerance is not a guarantee for an edited recipe or every manufacturer. No quantities are silently capped or replaced, and no alcohol values are written from manufacturer figures.

Pins freeze reviewed record identity and portion pairs, not nutrient values. Future USDA nutrient changes can flow into later meals through the existing reader/cache; this table is a dated comparison, not a perpetual guarantee.

## Whole-drink alcohol: reference comparison isolating stand-in error, not a measured drink

At each recipe’s standard amounts, published side = Σ(ml × cited ABV/100 ×0.789). Estimated side changes only stand-in terms to Σ(ml/100 × USDA alcohol g/100g × declared g/fl oz ÷29.5735295625). Non-stand-in alcoholic ingredients use the same cited ABV on BOTH sides, cancelling as a common baseline. Juices and simple syrup are assumed0g alcohol on both sides. This does not test the live USDA nutrition of the unchanged ingredients. No drink-level kcal claim is made; energy remains tested per ingredient.

Common baselines: [Patrón Silver tequila40%](https://www.patrontequila.com/faqs.html), [Bombay Sapphire UK gin40%](https://shop.bombaysapphire.com/collections/summer-collection/products/bombay-sapphire), [Yellow Tail Sauvignon Blanc11.5%](https://www.yellowtailwine.com/en-us/faqs/). Representative products are explicit; none asserts all tequilas, gins or white wines have these strengths. Stand-in sources are the per-ingredient tables above. Sources checked2026-12-01.

|Recipe at standard amounts|Stand-ins|Published-reference alcohol g|Estimated-reference alcohol g|Difference|Result|
|---|---|---:|---:|---:|---|
|Margarita|Triple sec|22.092|20.041|9.29%|PASS|
|Cosmopolitan|Citron vodka, Cointreau|17.358|15.754|9.24%|PASS|
|Mimosa|Prosecco|6.509|7.228|11.04%|PASS|
|French 75|Champagne|15.386|15.250|0.88%|PASS|
|White Lady|Triple sec|22.092|19.015|13.93%|PASS|
|Sidecar|Cognac, Triple sec|22.092|19.959|9.65%|PASS|
|Kir|Crème de cassis|9.350|10.296|10.13%|PASS|

The original seven alcohol stand-in recipes are covered above; the eighth recipe, Moscow Mule, is added in the final mixer table below. Negroni/Boulevardier retain unavailable Campari and sweet vermouth, so no complete alcohol result is asserted for them. No other recipe uses a retained stand-in. The reproducible calculation uses the actual recipe amounts and captured USDA alcohol values in tests/cocktail-reference-comparison.test.mjs and its dated fixture.

## Funded mixer supplement — 2026-12-01

PM16:45Z authorized up to6 more public USDA requests: one broad/strict search pair and one detail per mixer. Used5 (four search requests, one cola detail), cumulative102; this scope closed before the separately funded final3-request ginger-ale attempt below. No retry,429, model or app database access. No request spent merely to reach the ceiling. Complete search responses and detail energy/portions are retained in USDA-MIXERS-SEARCH.json and USDA-MIXERS-DETAIL.json.

Ginger beer:22 eligible exact-name branded hits, no compatible generic ginger beer. Generic beer, root beer and a whole Moscow Mule are different foods; no branded product was silently chosen. Ships unavailable with the existing plain note. No ginger-beer detail request spent because the candidate was unresolved.

Cola: reviewed [SR Legacy174852, regular carbonated cola](https://fdc.nal.usda.gov/food-details/174852/nutrients). Selected the explicitly regular, unbranded record, preferring its precise description/numeric portion to broad FNDDS cola; excluded diet/decaffeinated/flavoured versions and mixed alcoholic drinks. Its full detail declares1 US fl oz =30.7g; energy42kcal/100g, alcohol0g/100g, caffeine9mg/100g. Cuba Libre’s120ml uses that declared pair (about124.57g;52.32kcal), no assumed density or manufacturer choice. This does not alter the seven alcohol stand-in comparisons.

Existing hydration rule explains Margarita’s15ml day fluid: src/lib/intake/drinks-from-items.ts:63 makes the tequila/triple-sec intake rows alcoholic; hydration.ts:162 excludes alcohol from day drinksMl, and :224 excludes it from card ml. Lime contributes15ml. These exclusions already exist on1503 base293f66b9; unchanged here.

The already captured search response also lists FNDDS2710541 (Soft drink, cola) at42kcal,0g alcohol and9mg caffeine per100g, identical to SR174852 for these fields. Its portion detail was not fetched. The reviewed SR choice has the more explicit regular-cola name and the verified numeric fl-oz pair; no nutrient advantage over the FNDDS candidate is claimed.

## FINAL ginger-ale stand-in — PM16:53Z, checked2026-12-01

The final order authorized exactly one ginger-ale search pair and one reviewed generic detail. All3 requests succeeded (sequences103–105); no retry/429/model/app DB. Total105 is CLOSED. No further USDA requests for this PR. Full raw evidence: USDA-GINGER-ALE-SEARCH.json and USDA-GINGER-ALE-DETAIL.json.

Reviewed SR Legacy174846, Beverages, carbonated, ginger ale, declares1 US fl oz=30.5g,34kcal/100g,0g alcohol and0mg caffeine. Chosen for explicit generic carbonated identity and a verified numeric portion. It is a visible approximation for ginger beer, not a claim that the drinks are identical.

|Stand-in|USDA energy kcal/100ml|Cited ginger-beer energy kcal/100ml|Difference|Decision|
|---|---:|---:|---:|---|
|Ginger beer → generic ginger ale174846|35.07|43.50|19.39%|PASS under the approved20% energy rule|

Source: [Bundaberg Australian regular ginger beer](https://www.bundaberg.com/brew/ginger-beer/),182kJ/100ml ÷4.184kJ/kcal =43.50kcal/100ml. This selects an explicit regular full-sugar reference; it is not universal brand/market coverage. The [UK formulation](https://www.bundaberg.com/en-GB/brew/ginger-beer/) reports19kcal/100ml and would FAIL this approximation (about84.55% higher estimate); a person drinking that formulation cannot treat this as its exact nutrition. Both pages checked, no figure silently substituted.

For ruling B’s reference alcohol calculation, this non-alcoholic recipe mixer contributes0g on both sides, stated as an assumption rather than a measured label ABV. Vodka uses the same [Absolut40%](https://www.pernod-ricard.com/en/brands/absolut) baseline on both sides. At the standard45ml vodka/120ml ginger beer/10ml lime, Moscow Mule is14.202g vs14.202g,0% reference difference. The generator/test now covers all8 retained-stand-in recipes. No drink-level calorie measurement is claimed. Edited amounts still carry ingredient-level energy differences through; the closest-record label names ginger ale.
