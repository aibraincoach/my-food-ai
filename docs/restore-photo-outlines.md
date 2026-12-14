# Restore outlines without changing logged food

This #1486 one-off targets the five reviewed OpenAI-era photo meals only. It
never calls persistAnalysis or recompute. Planning loads the stored first photo,
runs the existing SAM segmentation and Meta identify in memory, and matches
unambiguous existing item names (exact first, then NFKC/case/space normalization).
Name uniqueness includes already-masked items, so duplicate portions are never
guessed. Ambiguous, caption-only and unmatched items remain unchanged and are listed.
Model traces stay in the private evidence directory; planning writes no database
rows or media. It does incur the two model calls. Inspect the matches before any
execution; the planner approves each plan SHA-256.

With Node 24, private production environment and the reviewed checkout:

```sh
node --env-file=<private-env> --import ./scripts/lib/server-only.mjs --import tsx scripts/restore-photo-outlines.mts plan <post-uuid> <new-private-directory>
node --env-file=<private-env> --import ./scripts/lib/server-only.mjs --import tsx scripts/restore-photo-outlines.mts execute <private-directory> --approve <approved-plan-sha256> --mapping <planner-mapping.json> --approve-mapping <mapping-sha256>
```

Plan all five; send their match/unmatched summaries and hashes to the planner.
The planner may approve explicit (postId, itemId, regionIndex) pairs for the same
physical food under different wording. Execute ONLY those pairs from the approved
mapping file; automatic name matches never add an extra item. The mapping SHA
binds the exact approval bytes and the original plan SHA binds every region name,
box and index, so a second SAM result cannot silently renumber the mapping. Each
pair must name an existing unmasked item and a named region of that frozen plan;
one item or region cannot be assigned twice. Rejected/unlisted items stay bare.
After approval, execute one meal at a time. The execute command uses the approved
SAM rasters rather than making new guesses. It checks the source photo SHA and
meal revision again, uploads only matched masks via uploadSelectedMasks with a
fresh operation/version UUID and verified dual writes, then updates only box and
mask_path on those existing current item IDs.

The serializable PostgreSQL transaction locks the meal, checks its entire revision,
and compares every food/history/nutrition row and post field before committing.
Only outlines and derived search/update metadata may change. Any nutrition,
name, grams, item count, status or other food change aborts the transaction.
No primary or R2 object is overwritten. An explicit SQL transaction refusal removes only fresh unreferenced mask paths,
checking persisted historical references first. A missing COMMIT acknowledgement
NEVER triggers cleanup: the server may still commit after psql was killed. The
operation records outcome-unknown, retains every uploaded path, and saves a
read-only reference observation. Wait for the transaction to settle before any
later cleanup; an early read showing no reference does not prove it cannot commit. The
operation evidence records its fresh prefix before upload so an interrupted
process can be inspected and recovered without guessing or repeating a write.
Execution re-checks active queued/running jobs. Error evidence retains sanitized
SQL refusal reasons and both commit/cleanup failures; needs-inspection also covers
an uncertain commit acknowledgement. Do not blindly rerun an interrupted execute; inspect its operation record, meal
revision and reference query first.

After each meal, retain the before/after fingerprints and actual owner mask GET
proof. Unmatched items are a reported limitation, not permission to edit food.

The R2 read switch still requires the live SHA count gate and pre-generation
reconciliation. In particular, a primary-success/mirror-failure during deferred
variant persistence is caught by those checks; a successful image response alone
does not certify both stores.
