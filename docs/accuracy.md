# How accurate the numbers are

## Impossible numbers (#1822)

`src/lib/nutrition/limits.ts` holds the rules. A food record or an estimate that breaks one is passed over; if none is
left, the food has no number. A wrong rule would hide a right number, so every USDA record was run through them on
Dec 25, 2026:

| Source | Records | Refused |
|---|---|---|
| FNDDS 2021–2023 | 5,432 | 0 |
| Foundation Foods, Oct 2026 | 424 | 0 |
| SR Legacy, Apr 2018 | 7,793 | 0 |

Two rules were loosened by this run: Cuban coffee (199 mg of caffeine per 100 g) counts as an espresso, and sugar may
exceed carbohydrate by 5 g, because one ham record lists 5 g of sugar and no carbohydrate.

Not covered: Branded records, which aren't in these files. Japan's food table, barcodes, labels and typed numbers are
not checked by these rules; a typed number belongs to the person, and a pack's to the pack.
