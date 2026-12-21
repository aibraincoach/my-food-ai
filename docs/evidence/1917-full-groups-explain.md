# EXPLAIN ANALYZE: `public_meal_ids` with `full_groups` (0191)

Captured on a disposable local stack (`scripts/test-stack.mjs`, migrations through **0193** on branch `feat/1810-part2-grouping-20261220`, head `be2b2480`). Fixture prefix `ex1917_`: **6,000** singles + **2,000** two-photo groups (**10000** seeded ready `everyone` posts in-transaction). Photo screening rows use `verdict = none` with `source_sha256` set. `public_meal_ids` applies keyset `(p_before_eaten, p_before_id)` only at card selection (`real_page` / `more`), not in the `eligible` CTE.

```bash
node --env-file=.env.test.local scripts/run-1917-public-meal-ids-explain.mjs
```

## Result

```
QUERY PLAN------------------------------------------------------------------------------------------------------------------------------
 Limit  (cost=0.25..0.37 rows=12 width=73) (actual time=214.218..214.221 rows=12 loops=1)
   Buffers: shared hit=112400
   ->  Function Scan on public_meal_ids  (cost=0.25..10.25 rows=1000 width=73) (actual time=214.216..214.218 rows=12 loops=1)
         Buffers: shared hit=112400
 Planning Time: 0.031 ms
 Execution Time: 214.233 ms

Time: 215.558 ms
 first_page 
------------
         12

Time: 206.955 ms
```

First page returned **12** cards (`first_page` count in script output). Planning Time and Execution Time: **214.233 ms** execution; **112400** shared buffer hits (first match in plan).

Captured: 2026-12-21 (UTC), stack Postgres on `127.0.0.1`, capped parent `taskset -c 0,1 nice -n 19` when the stack was started with `TEST_STACK_CAPS=1`.
