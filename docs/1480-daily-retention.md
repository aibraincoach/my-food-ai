# Daily bounded retention (#1480)

0091 registers three stable pg_cron names, at 03:10/03:20/03:30 UTC: my-food-ai-retention-cron-runs, my-food-ai-retention-model-calls, my-food-ai-retention-jobs. One batch per day, capped at 5000/1000/1000 respectively. Each command uses a transaction with a 1-second lock timeout and 5-second statement timeout. The existing dry-run functions and audit ledger remain.

Dependencies: applied 0071-0073. This scheduling migration may be applied independently before 0090, using the installed trace rule until 0090 replaces it. It does not authorize production scheduling. A separate production order must include its dry-run counts and required private trace backup.

Local pg_cron stand-in recorded all three schedules. Executing each recorded command against 5001/1001/1001 seeded eligible rows deleted exactly 5000/1000/1000, left one eligible row per rule, and produced matching retention_summary counts. Rollback removed the three names. The existing five SQL retention tests pass after removing their dependency on the obsolete command-line runner; trace expectations now use the plain 30-day rule.

The old scripts/retention/run.mjs and its CLI-only test are deleted. Local receipts: state/build/b-weight/retention-db-1 and retention-files-1. Local PostgreSQL cleanup succeeded. Production remains held for an exact order.
