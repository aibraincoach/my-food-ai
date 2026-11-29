# R1-local #1084 bounded mismatch reader

Built on main 02d29a2ff54b097a9223d4d0e539cb9f01a9c931. Branch: fix/1084-bounded-mismatch. Local worktree: /tmp/mfa-1084-bounded-mismatch. No production access, model calls, deployment or merge.

The old single SELECT is replaced by one psql connection holding one repeatable-read, read-only transaction. SET LOCAL bounds are 5 s per statement and 1 s per lock, checked on that connection along with actual write refusal. Meal and saved-meal keyset pages each cover at most 200 parents. Each page uses cache primary-key lookup. Pages execute sequentially, with no retry; an exclusive attempt file prevents reusing the output directory. Errors discard all collected rows and leave only attempt and HOLD evidence. Full private ordering keys preserve the old kind/user/meal/time order and tied flag ranks; they are stripped from returned records. The existing local --rows path stays offline.

## Scale and acceptance evidence

The planner's 04:30Z correction explicitly pins a conservative SYNTHETIC scale, rather than 2× measured whole-production counts. SCALE.json records 10 accounts, 5,000 ready posts, 500 deleted and 200 non-ready posts, 12,000 current and 12,000 superseded items, 12,000 nutrition rows with 40 micronutrients, 1,000 saved meals with six foods each, and 50,000 cache rows split equally between detail and search. Search payloads each contain 200 synthetic food objects, shaped/sized like the retained scale fixture. Existing local fixtures remain; total output is 18,415 rows.

- All 36 final page plans are ≤500 ms. Maximum: 175.233 ms, saved page index 3. PAGE-TIMINGS.json contains every page; RESULT.json also includes client-observed read times and verified transaction bounds.
- ALL-EXPLAINS.json, SLOWEST-EXPLAIN.json and SLOWEST-MEAL-EXPLAIN.json include ANALYZE/BUFFERS. Active indexes include post_items_current_post (post_id), item_nutrition_pkey (post_item_id), and fdc_cache_pkey. No cache sequential scan appears in any plan. INDEX-CHECK.json records the inspection. The slowest saved page naturally does not execute the meal branch, so the slowest meal plan proves its active joins separately.
- The canonical sorted old/new JSON output matches byte for byte on the same fixture. EQUIVALENCE.diff is empty, SHA256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855. The complete rank(old) and rank(new) JSON also matches exactly, including checked and flagged order.
- A real pg_sleep(6) page hits SQLSTATE 57014 after 5049.9 ms under the 5 s statement timeout. TIMEOUT.json and private/timeout-ordered/ contain one attempt and one failure, no report; there is no retry.
- FINAL-TESTS.tap: 32/32 pass, including real local write refusal even when PGOPTIONS is ignored, indexed descriptions, keyset progress across empty-food parents, error abort and output-directory reuse refusal, guard validation, and existing ranking tests. ESLINT.txt is empty (exit 0); git diff --check passes.

## Limits and retained development evidence

No whole-production size, production timing, production result, or phone behavior is proved. Local owned synthetic fixtures are retained for the reviewer; unrelated fixtures were preserved. There are no running seed/read processes. After review, remove only the 1084scale namespace via the local proof kit. The first seed was terminated by the command runner at 60 s; counts identified exactly the missing cache batches, which were completed without replaying completed writes. Early development exposed a stdout parser typo and a rank-order comparator error; both were fixed and the final proof above rerun. Prior failed development attempt directories remain for provenance.

The current scripts/cleanup.sh was inspected, not executed: it can delete other worktrees and remote branches, while the pending #959 order explicitly requires a safe registry-based replacement. No other worktree, profile, stash or branch was removed. Root checkout is untouched.

Review next: reviewer checks this exact committed head, then planner performs the exact-head result check. No merge authority is requested by this receipt.
