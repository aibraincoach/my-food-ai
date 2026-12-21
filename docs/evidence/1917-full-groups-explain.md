# EXPLAIN ANALYZE: `public_meal_ids` `full_groups` (0191)

Run on disposable DB after seeding ~10k public posts and ~2k groups (planner item A):

```bash
SUPABASE_DB_URL=... psql -XqAt -c "EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.public_meal_ids(NULL, NULL, 12, NULL) LIMIT 12;"
```

0191 rewrite (2026-12-21): `full_groups` uses set-based `group_sizes` + `eligible_group_counts` joins instead of a per-group correlated `HAVING` subquery on `meal_group_posts`. Capture timing here on the final head before merge.