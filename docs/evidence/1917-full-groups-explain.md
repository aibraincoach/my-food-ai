# EXPLAIN ANALYZE: `public_meal_ids` with `full_groups` (0191)

Captured on a disposable local stack (`scripts/test-stack.mjs`, migrations through **0193** on branch `feat/1810-part2-grouping-20261220`, head `25fa2e68` / prior `b58f7115` keyset fix; `public_meal_ids` unchanged in 0193). **Delivery head `e0a8fa9b`:** re-run the seed + `EXPLAIN` block below before merge (0193 owner MCP feed only; `public_meal_ids` body unchanged). Prior numbers: **10,002** ready `everyone` posts and **2,000** two-photo meal groups. Photo screening rows were cleared (`verdict = none`, `source_sha256` set) so anonymous eligibility matches production public-feed rules. `public_meal_ids` applies keyset `(p_before_eaten, p_before_id)` only at card selection (`real_page` / `more`), not in the `eligible` CTE (PPLX/AGY paging fix).

```bash
# SUPABASE_DB_URL from TEST_ENV_FILE after test-stack up; seed + explain in one transaction (rolled back after capture).
psql -X "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f - <<'SQL'
-- … seed 6000 singles + 2000 groups (4000 grouped photos), ANALYZE, then:
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.public_meal_ids(NULL, NULL, 12, NULL) LIMIT 12;
SQL
```

## Result (final head with 0190 push-backoff + `auto_join_pending` ordering fix)

```
 Limit  (cost=0.25..0.37 rows=12 width=73) (actual time=198.357..198.360 rows=12 loops=1)
   Buffers: shared hit=94400
   ->  Function Scan on public_meal_ids  (cost=0.25..10.25 rows=1000 width=73) (actual time=198.356..198.357 rows=12 loops=1)
         Buffers: shared hit=94400
 Planning Time: 0.029 ms
 Execution Time: 198.372 ms
```

First page returned **12** cards (`first_page` count query matched). Group seed used `meal_group_posts` pairs with shared locations; singles have photo media only.

Captured: 2026-12-21 (UTC), stack Postgres on `127.0.0.1`, capped parent `taskset -c 0,1 nice -n 19`.