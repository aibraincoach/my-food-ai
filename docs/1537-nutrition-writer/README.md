# One nutrition writer and atomic saved drink copies

Provisional migration0122 consolidates the16 effective INSERT sites from
origin/main a40292df175d12d40fe8b127be0038c87b44afb0 into one private typed
`store_item_nutrition` writer. Fifteen PL/pgSQL bodies use PERFORM; the existing
SQL-language two-argument JSON adapter uses SELECT and retains UPSERT behavior.
Fresh callers explicitly refuse duplicate rows with23505. Caller expressions,
casts, SQL NULL/JSON null distinctions and join tails are retained. Caller
headers are replaced in place, retaining owner/ACL/configuration. No client or
service role can call the internal typed helper directly.

Saved copies prepare under authenticated ownership, resolve drinks before any
new post exists, then publish nutrition, intake, receipt and last-logged changes
in one service-only transaction. Sheet drinks use the existing exact pin and tea
policy. Item drinks use current owned canonical records; detached originals use
the existing fresh selection resolver with name/quantity as untrusted intent.
Mass-only records preserve gram nutrition and invent no ml/intake. MEXT retained
mass records use the current joined-record reader/scaler. Unknown caffeine stays
unknown. Saved amounts/nutrients/ABV never certify a resolved drink. An opaque
SQL-issued version binds the snapshot and current record projection; ordinary
saved rows stay in SQL to preserve numeric precision and all existing metadata.

The previous saved-copy/repair RPCs are removed. Normal post copies retain their
receipt/replay/cancellation and capture-zone semantics. Obsolete queued
saved-copy repair jobs fail before marking a meal ready; Try again does not
convert those jobs into a fresh model run. Deployment must reconcile/drain such
jobs before releasing workers. No production inventory or reconciliation has
been performed by this change.

## Verification

`INVENTORY.json` pins the original16 effective source definitions and migration
hashes. `REWRITE-CONTRACTS.json` records exact14-column expressions and rewritten
body hashes. `typed-writer.sql` is the deterministic consolidation prefix from
`scripts/lib/nutrition-writer-source.py`; the actual migration also implements
atomic saved publication. The source audit projects one effective INSERT writer.
Two exact-hash0112 DO blocks only change display-name/social RPC permissions;
other dynamic SQL still fails the audit.

The native hard gate is `tests/db/shared-nutrition-writer.test.mjs`: actual16
baseline/candidate RPC comparisons in separate rolled-back connections, exact
numeric text/NULL/record comparison, current-body hashes, owner/ACL/config/
language parity and fresh/UPSERT controls. The retired saved caller is compared
with the new current publisher through a disposable pg_temp fixture. No public
compatibility wrapper is installed.

`tests/db/saved-copy-repair-atomic.test.mjs` replaces postcommit repair controls
with current concurrent publication, stale/cancel/owner refusal, response-loss
replay after deletion, unknown facts, ACL, forced late-write rollback, native
precision and physical deleted-source item publication. Existing record,
MEXT, structured-comment, receipt, snapshot and unknown-caffeine assertions are
retained and adapted to the current service boundary. Historical0044 rollback
reintroduces its old dependency only inside the surrounding rollback.

Native/DB/full/build checks have not been executed during preparation. These
files are a prepared gate, not runtime acceptance. Physical phone/browser and
production checks have not been performed.

The fresh-selection unit controls inject the matcher/detail response and inspect
which identity reaches the real orchestration. The native publication controls
supply approved deterministic service facts. These are separate scopes; they do
not establish provider-to-SQL end-to-end acceptance. A legacy detached snapshot
that erases every drink hint and has an unrecognizable name is a documented
classification/inventory limit; this change does not claim universal recovery
of arbitrary erased metadata.
