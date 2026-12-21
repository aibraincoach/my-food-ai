# MEXT report DB test isolation (2026-12-21)

Merge head under test: `8edfe0505c4b42375a9116a4ba32b90cfcdf1a2a` (#1917).

## Hypothesis

`tests/fixtures/mext-report-main.sql` pages meals with `order by p.user_id, p.id limit 200`. The test inserts its own post in the same transaction but reads the global report; after earlier `tests/db/*` commits, the fixture post may not appear on page 1, so `oldUsda` is undefined (`mext-report.test.mjs:22`).

## Evidence

| Run | `ready` posts | Page-1 cap | `mext-report.test.mjs` |
|-----|---------------|------------|-------------------------|
| Fresh disposable stack, test alone | 0 (insert only in txn) | — | **pass** (`mext_alone_exit=0`, head `8edfe050`) |
| After all sorted `tests/db/*.test.mjs` except `mext-report` (and except `r2-sweep-claimed-payload`) | **1103** | **200** | **fail** — same `TypeError: Cannot read properties of undefined (reading 'line')` |

Full `npm run test:db` on prior isolated runs (not #1917-specific): `393 pass / 1 fail` on `isolated-57a149d8-1917final5`, `isolated-3e6f2071`, `isolated-c92d7285`, `isolated-80026a6d-84326final6` — all same failure site.

Paged reader contract aligned on **main** in `79c21326` (`tests/fixtures/mext-report-main.sql` + test). Failure is **pre-existing on that base** when the disposable DB already holds >200 ready posts before this test runs (ordering issue in full suite, not meal-group SQL).

## Planner directive

Do **not** call isolated `run-suite.sh` / merge evidence **green** until `test:db` is clean or this flake is fixed on main separately.