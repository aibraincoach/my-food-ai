# Wine labels (#1501)

The existing identify request transcribes nullable printed fields for each wine item. It never adds a knowledge request or discards other meal items. Real bottle-label reading accuracy is **unproved**: this pass uses scripted transports and local fixtures only.

Printed producer + wine + vintage form the item name. Either missing producer or wine name displays Wine (label unreadable), without inventing a brand. Text shorter than two characters is unreadable; ABV outside 5–25% is unknown. Known grape/style names select the reviewed colour table; an unlisted style uses only an explicitly printed colour. With neither, nutrition is unavailable. There is no colour inference from appearance.

Amounts are 150 ml by default, 750 ml for an explicit bottle-only caption or “a bottle of …”, 375 ml for half a bottle (EN/JA captions). The selected USDA colour reference supplies estimated calories/macros from its own verified declared volume weight. Millilitres are never treated as grams. The ml form emits a fixed-template correction carrying source index, exact name and ml. The worker rejects a different name, missing/different ml or missing/duplicate source index before persistence, using the existing visible exactness error. Compliant edits preserve wine provenance and scale the stored amounts by the ml ratio, ignoring a model mass guess. Ordinary text corrections retain the previous behavior. No new SQL or writer is added.

|Colour|Reviewed USDA id and record|Declared portion|
|---|---|---|
|Red|173190 Alcoholic beverage, wine, table, red|1 US fl oz = 29.4 g|
|White|174837 Alcoholic beverage, wine, table, white|1 US fl oz = 29.4 g|
|Rosé|171908 Alcoholic beverages, wine, rose|1 US fl oz = 30.3 g|
|Sparkling|2710687 Wine, sparkling|1 US fl oz = 30 g|

Public record identity and portions checked 2026-12-01. Red and rosé consumed the entire authorized #1501 budget of two detail reads; white and sparkling reuse #1508's captured evidence. Runtime uses the existing detail reader/cache and refuses a changed identity or portion. The US fl oz conversion and its NIST source are in nutrition/units.ts.

USDA reference alcohol is removed. Alcohol is ml × printed ABV / 100 × 0.789 g/ml. If ABV is unreadable, **only Champagne** uses 12%, explicitly labelled typical for Champagne, never the strength of that bottle. Source: [Comité Champagne FAQ](https://www.champagne.fr/en/champagne-frequently-asked-questions?nid=609) (about 12%, ±0.7%). Every other style without a printed ABV remains unknown; no midpoint is chosen. Existing incomplete-alcohol notice and exclusion of unknown quantities apply. Colour nutrition is a labelled closest-record approximation, not a bottle-specific panel.

The 25 adopted EN/JA style profiles, two short general notes, source URLs and checked dates live in src/lib/intake/wine-styles.json. Champagne and Prosecco are distinct; Koshu is included. The Grüner profile uses white pepper and lime, both supported by its source. General notes are style-level, not a tasting claim about the photographed bottle. An unknown style gets no notes. Source links appear beside the notes. JA text was adopted by the PM and receives reviewer double-reading; it is not native-reviewed.

Compact validated wine metadata travels beside the selected reference in the existing 0090 resolution JSON, including through copies and volume changes, within its 2048-byte envelope. No migration, production change, real-model collection or private meal photo is part of this pass. Stacked on PR1508 (68e2580d), itself on PR1503 and PR1491; the production release chain remains separately held.
