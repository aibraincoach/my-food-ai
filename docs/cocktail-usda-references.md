# Cocktail reference review — 2026-12-01

Pinned USDA references are reviewed choices, not automated candidate selections. Runtime recipes perform detail reads by these exact ids; no search or model chooses an ingredient. Known captions override photo identification.

## Approximation decisions

USDA kcal/100ml = kcal/100g × declared grams per fl oz / 29.5735295625. Relative difference = abs(USDA − published)/published ×100. All figures below are per100ml. Passing this energy tolerance does not establish equality of alcohol, sugar, or other nutrients; each stand-in stays visibly labelled as an approximation. Generic triple sec uses Cointreau as an explicit representative, not a claim about every brand. Published direct energy declarations are used, so no alcohol/sugar estimation formula is needed.

|Ingredient|USDA id; kcal/100g; g/fl oz|USDA kcal/100ml|Published kcal/100ml|Difference|Decision and source|
|---|---|---:|---:|---:|---|
|Triple sec / Cointreau|2710623; 279; 30|283.02|309|8.41%|PASS; [Cointreau L’Unique (representative orange triple-sec)](https://www.cointreau.com/fr/fr/faq)|
|Crème de cassis|2710623; 279; 30|283.02|289|2.07%|PASS; [Bardinet Dijon 15%, manufacturer sheet dated2016-06-08](https://www.eurodistribution.fr/eurodis/fiches-techniques/1Y00-35106.pdf)|
|Champagne|2710687; 75; 30|76.08|75|1.44%|PASS; [Moët Brut Impérial, producer-supplied specification](https://onlineshop.wedl.com/dta.php/vendfiles/wedl/prodspecs/de/051078.pdf)|
|Prosecco|2710687; 75; 30|76.08|68|11.88%|PASS; [Mionetto DOC Extra Dry](https://e-label.henkell-freixenet.com/global/en-en/109481.html)|
|Citron vodka|174818; 231; 27.8|217.15|221|1.74%|PASS; [Absolut Citron40%](https://www.pernod-ricard.com/en/brands/absolut)|
|Cognac|174815; 231; 27.8|217.15|224|3.06%|PASS; [Rémy Martin VSOP40%](https://www.remymartin.com/en-uk/collection/vsop/)|
|Sweet red vermouth|173176; 160; 29.5|159.60|145|10.07%|PASS; [Martini Rosso15%,87kcal/60ml ×100](https://www.bacardilimited.com/nutrition/martini?brand_locale=en-GL)|

Campari and dry vermouth remain unknown: no reviewed compatible portioned record meeting the approved comparison. Mint has no verified sprig weight; lime has no verified wedge weight. Ginger beer and cola also remain unknown: no compatible portioned record established in the closed request budget. These unavailable items remain in the meal; known ingredients are summed.

Sweet wine173176 is the PM-reviewed tie-break between2710692 (FNDDS) and173176 (SR Legacy), choosing SR Legacy for its numeric portion format. Its explicit1fl oz/29.5g pair and160kcal/100g pass against Martini Rosso145kcal/100ml. No ambiguous automated choice was made.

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
|Ginger beer|—|—|UNKNOWN: no verified portioned record within the closed request budget.|
|Cola|—|—|UNKNOWN: no verified portioned record within the closed request budget.|
|Dry vermouth|—|—|UNKNOWN: No compatible portioned reference was established in the bounded public USDA check.|
|Sweet red vermouth|173176 Alcoholic beverage, wine, dessert, sweet|1 fl oz = 29.5g; undetermined: fl oz|Approximation|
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

All USDA record/portion checks and published-page checks dated2026-12-01. Public API total97 requests:63 initial +12detail +12targeted +3last details +6energy/search +1reviewed sweet detail. The98 ceiling is closed; no additional USDA calls. Candidate/portion evidence is not model-choice accuracy. No real model or app database calls.

## Cache and parser

FNDDS full quantity descriptors accept only explicit volume units and optional exact(no ice). Iced, unspecified, glass, shot, jigger and bottle descriptors are rejected. Existing fdc-detail-v2 envelopes gain a declaredPortionFormat2 stamp; required-portion readers refresh an older extraction once through the existing detail/cache path. No SQL, writer redefinition, or alternate cache.

## All16 recipe coverage

Known includes visibly approximated references. An unspecified zero-calorie soda top-up is not assigned a volume.

|Recipe|Ingredients with known or approximate nutrition|Unavailable ingredient|
|---|---|---|
|Margarita|Tequila, Triple sec, Lime juice|None|
|Negroni|Gin, Sweet red vermouth|Campari|
|Dry Martini|Gin|Dry vermouth|
|Cosmopolitan|Citron vodka, Cointreau, Lime juice, Cranberry juice|None|
|Moscow Mule|Vodka, Lime juice|Ginger beer|
|Cuba Libre|White rum, Lime juice|Cola|
|Mimosa|Orange juice, Prosecco|None|
|Boulevardier|Bourbon whiskey, Sweet red vermouth|Campari|
|French 75|Gin, Lemon juice, Sugar syrup, Champagne|None|
|White Lady|Gin, Triple sec, Lemon juice|None|
|Sidecar|Cognac, Triple sec, Lemon juice|None|
|Kir|Dry white wine, Crème de cassis|None|
|Black Russian|Vodka, Coffee liqueur|None|
|Mojito|White rum, Lime juice, White cane sugar, Soda water|Mint|
|Whisky Highball|Whisky, Soda water|None|
|Gin and Tonic|Gin, Tonic water|Lime|
