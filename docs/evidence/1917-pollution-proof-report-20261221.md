# #1917 pollution proof report (cursor-builder, 2026-12-21)

Planner conditions (a) and (b).

## Stack

- **Fresh stack:** `TEST_STACK_DIR=/tmp/mfa-proof-fresh-20261221`, `TEST_PG_PORT=55451`, env `/tmp/mfa-proof-fresh-20261221.env` — migrations through **0192** on branch `feat/1810-part2-grouping-20261220` (0191/0192 present).
- **Baseline assertions:** projection/discover/examples **meaning** matches **ec7d8eae**. The harness differs on purpose: `test.before` runs `cleanupCommittedPublicFeedFixtures()` and eaten-at values use `publicFeedEatenAt()` from `sharing-helpers.mjs` so committed paging seeds cannot flake ranking order. No fixture-id scoping or discover filler/cursor assertion edits.

## (a) Cause proof

| Run | Log | Result |
|-----|-----|--------|
| Target suites **alone** on **fresh** stack (before paging) | `docs/evidence/1917-proof-fresh-alone-20261221T.log` | **19 pass / 0 fail** (discover×3, examples×5, public-front-page×10, owner-mcp×1) |
| **`public-feed-paging` without teardown** (ac6ea3fa copy), then same suites on **same** DB | `docs/evidence/1917-proof-after-paging-pollution-20261221T.log` | **8 pass / 11 fail** — same planner-named projection failures as polluted shared run |
| After **`public-feed-paging` with teardown** (current file), same suites on polluted proof DB | ad-hoc re-run | **19 pass / 0 fail** |

**Conclusion:** Not a 0191/0192 SQL regression in isolation; failures reproduce only after committed paging seeds. Fix belongs on the **polluter** (`public-feed-paging`).

Pollution mechanism: paging tests `psql()` **commit** large `pfa_*` / `pfb_*` / `pfc_*` feeds; transactional `sharing-helpers.run()` rolls back but still **reads** committed rows via `public_meal_ids` / `discover_meal_ids`.

## (b) Fix and assertion policy

### Polluter fix (only harness loosening allowed)

`tests/db/public-feed-paging.test.mjs`: `cleanupPagingFixture()` deletes users whose handles match `^pf[a-z]_` (and group/posts), called in **`finally`** on tests a–g so commits do not leak.

### Reverted (no assertion meaning change)

WIP loosening from `docs/evidence/1917-wip-test-harness.patch` **not** applied. Assertion text matches **ec7d8eae**; only the accepted harness helpers above (`test.before` cleanup + `publicFeedEatenAt`) differ from that revision. **No** fixture-id scoping changes to document.

### Rollback / owner MCP (schema repair, not projection loosening)

`tests/db/rollback-meal-groups.test.mjs`: `repairOwnerMcpCatalog()` after re-apply (0181 `owner_mcp_table_columns` / `owner_mcp_table_order`) because partial re-apply can leave SQL catalog stale vs TS `OWNER_TABLES`.

### `REFUSED_COLUMNS` (`src/lib/agents/owner-tables.ts`)

Added denials (visible columns agent tools must not return; not secrets):

| Column | Table | Why |
|--------|--------|-----|
| `auto_join_pending` | `meal_group_posts` | Push/auto-join pipeline flag; not owner-facing tabular data |
| `send_claimed_at` | `meal_group_questions` | Notification claim lease; internal delivery |
| `push_attempts` | `meal_group_questions` | Push retry counter |
| `push_outcome` | `meal_group_questions` | Push result enum |

`OWNER_TABLES` for `profiles` already lists `group_suggestions_enabled` and `group_notify`; repair keeps SQL `owner_mcp_table_columns('profiles')` aligned.

## Verification command (fresh proof DB, strict tests + paging teardown)

```bash
source /tmp/mfa-proof-fresh-20261221.env
MFA_TEST_DISPOSABLE=1 node --import ./scripts/lib/server-only.mjs --import tsx --test tests/db/public-feed-paging.test.mjs
MFA_TEST_DISPOSABLE=1 node --import tsx --test \
  tests/db/discover-round71.test.mjs tests/db/official-examples.test.mjs \
  tests/db/public-front-page.test.mjs tests/db/owner-mcp.test.mjs
```

Shared loopback (`55449`) may still carry **pre-fix** commits until paging teardown runs in full `test:db` ordering (`public-feed-paging.test.mjs` sorts before `public-front-page.test.mjs`).