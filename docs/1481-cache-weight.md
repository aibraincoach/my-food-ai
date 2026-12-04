# Local USDA cache evidence (#1481)

Search entries now use fdc-search-v4 keys and kind; exact detail entries use fdc-detail-v2 keys and kind. Old keys/kinds are not read. Search and detail values keep their parsed id, description, aliases, type/category, brand where used, serving information, portions, and every consumed nutrient value/name/unit. Nutrients are stored as [id,name,unit,value] tuples instead of repeating four JSON property names. Nothing is discarded from the nutrient list: scaleNutrition maps every entry into micronutrients. Detail responses no longer cache the full unconsumed USDA object.

The deterministic comparison exercised real resolveFoodMatchDetailed and getFoodById calls, their network parsers and both cache-hit paths on base 8f5c9a98 and the changed code. Transport was intercepted; no live provider/database request occurred. The meal food is Jackfruit, raw (the existing public USDA fixture, id174687). Ten additional foods use explicitly synthetic fixed values and identities: cooked rice, chicken breast, broccoli, apple, banana, egg, whole milk, salmon, potato, carrot. These are parser equivalence cases, not measured dietary data.

All eleven chosen identities, every macro/micronutrient value and cup/piece portions are identical before and after. PostgreSQL pg_column_size(response), eleven rows of each kind:

| Kind | Before mean bytes | After mean bytes | Before total | After total |
| --- | ---: | ---: | ---: | ---: |
| Search | 1496.27 | 865.18 | 16459 | 9517 |
| Detail | 1717.91 | 915.00 | 18897 | 10065 |

Search rows are 42.18% smaller; detail rows 46.74% smaller. These fixture results are not a prediction for all production rows.

The external cleanup script uses CASE: v4 search keys survive without opening response JSON; only v2 detail keys inspect their kind. Everything else is unreadable. sha256: 1d7289dbe1113b223a026c09d2e56d1baf9e76e1b68f5bcf272c397cc93bcbb6. Local dry-run/delete/restore passed: backup count matched candidates, no old rows remained, two current rows survived, and restoration matched the full pre-delete content hash. Private receipts: fdc-v4-cleanup-20261201/local-r1. PostgreSQL stopped afterwards. No production cleanup is authorized by this proof.

Focused codec/identity, tea, portions, food selection, FDC response budget/trace and prior-caption/availability/hint tests passed. Existing API route fixtures were updated to encode their current typed cache values; HTTP route files were not executed in this local pass. The numbers SQL readers and smoke fixture now use current cache keys/payloads. No root suite was run, per the plan.

Shared receipts: state/build/b-weight/CACHE-BYTES.json, cache-bytes-2, before-file-5, file-10/11/12. Reviewer/planner checks and exact production orders remain required.
