# Matched record identity with nutrition

Keep the description and data type of the record that supplied the stored nutrition. The application uses the installed 0087 pair columns and current publication functions. This change adds no migration, backfill, catalog import or provider request.

The existing `recordMetadata(food, sourceRef)` interface remains available to fresh matching, wine, cocktail and recompute callers. It preserves valid supplier text exactly. Missing, blank, oversized or incomplete pairs become two nulls before a constrained write. The limits are 500 description characters and 80 data-type characters. Numeric source references include the derived blend's own `0` identity. Estimate, unavailable, MEXT, label and person-entered source references carry a null FDC pair; an approximation basis or display name never supplies it.

`scaleNutrition` carries the pair with exact, closest and blend results, including unknown-quantity results. The scaled MEXT and soda-water outputs explicitly carry null FDC metadata. Numeric scaling, source selection, resolution receipts and MEXT marker behavior remain unchanged.

| Current boundary | Pair source |
| --- | --- |
| Fresh analysis, wine, cocktail and fresh recompute | The same selected record that supplied the numbers |
| Copied analysis and prior wildcard reads | Stored pair; missing historical text stays null |
| Portion reuse, leftovers and unchanged correction | Stored pair through the existing amount-preserving path |
| Fresh correction, selected item edit and food publication | The selected food's scaled pair |
| Branded FDC barcode | Original supplier description/type, independent of a saved display-name correction |
| Own/OFF barcode, label and water/person facts | Two explicit nulls |
| Current drink-facts helper | Selected tea/coffee/cola supplier; also used by saved-copy repair |

Retired drink-identification and correction modules remain deleted. Their current replacements keep the existing wine, cocktail, hot-pot and typed drink decisions. A shared hot-pot exclusion clears the pair with its existing marker contract.

Workers request the pair through `getCurrentItems({requireNutrition:true})` and the existing explicit portion query, retaining current resolution fields. Ordinary `getCurrentItems` and batched Feed/UI projections do not start downloading or emitting unused record text. No extra USDA detail or cache request reconstructs an absent pair.

Installed SQL copy semantics remain authoritative: same-reference copies keep the source row's pair, including nulls; a changed source uses the new payload pair or null. The application supplies the same contract explicitly, so tests inspect outgoing payloads as well as stored rows.

Focused tests cover supplier/basis independence, blend zero, null quantities, malformed pairs and bounds, barcode display renames, own/OFF and label clearing, and amount-preserving copies. Current MEXT, wine, cocktail and source-writer checks remain in the focused set. Disposable HTTP/RPC tests exercise fresh matching, prior copies, portion changes, unchanged/fresh corrections and selected edits with no extra identity lookup. Current-head execution results belong in the PR result; reading these tests alone is not runtime evidence.
