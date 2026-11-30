# Stale-state conflicts must not enter PostgREST transaction retries

Migration 0089 changes ten applied public function bodies only by replacing the stale-state SQLSTATE with PT409. It is generated as reviewed plain SQL, with the original body md5s checked before any replacement and a zero-match assertion inside the transaction. Statement and lock limits are 5 s and 1 s. A mismatch rolls back the whole migration; do not bypass its pins.

The authorized production read found the same ten signatures and body hashes as the fresh local replay of 0001–0077 (retired 0022 absent) plus 0088. The local fixture substitutes inert cron/network extension plumbing; no function selected for 0089 is altered by that substitution. No production definition or row was changed by the read.

Apply 0089 before the pending 0084 and 0087 writer replacements. Their stale-state raises are changed to PT409 too, and 0087's sixteen pins are recomputed after 0089 and 0084. The disposable stack and SQL inventory use that same explicit replay order. The rematch writer amendment is separate and waits for the 0078 chain; it is not included in this urgent fix.

The app handles PT409 only. Loss of meal ownership finishes the superseded job with a diagnostic and does not fail the newer meal; other stale state becomes a visible failure without a retry. See 1334-stale-state-sites.md for every applied raise site. Genuine deadlocks retain their existing retry behavior.

Production apply and app merge require separate named PM orders. Before apply, snapshot pg_get_functiondef for each of the ten pinned signatures in one bounded read-only transaction and save privately. After apply, read back the ten new body hashes and assert zero public function bodies containing the retired serialization code or name. No backfill or meal change is needed.

The prepared rollback is docs/rollback/0089_stale_state_pt409.sql. Revert the app first. The rollback refuses if a writer has changed since 0089, then restores the original definitions in one bounded transaction. It reintroduces the retry hazard, so use it only if the repair breaks a writer. Never overwrite later pending-writer deployments with this rollback.

Validation is in progress. Apply/restore/apply, exact body equality, and the guarded rollback passed locally. The base zero-match test is red (ten functions), and the repaired applied set is green (zero). Two real PostgREST calls returned HTTP 409 / PT409 immediately, one call each. Worker outcome checks pass; the first focused run also caught the media route’s obsolete code check, now fixed. Pending-chain replay, focused recheck, build, TSC, lint, database tests and sixteen gated root batches remain. No production apply is authorized by these receipts.
