Head at submission: ccfbdee156c48bb072d1b779c1b0df46afeb21a6
Model proof: model_preference = geminineon
Model selected (picker item): Gemini 4 Neon
Exact-prompt request matches: 1
Completion observation: {"network":false,"suggestions":0,"streaming":false,"uiTerminal":true,"uiFollowups":5,"stableScope":"main-through-followups","stableAnswerPolls":6}
Elapsed since Enter: 73.0s
Elapsed since tab open: 84.9s
Prompt submitted: code review https://github.com/aibraincoach/my-food-ai/pull/1917
Completion evidence: ui-finished-followups-and-stable-answer
Model evidence: submitted request model_preference = geminineon

Answer
Links
Images
4:26 PM

code review 
 aibraincoach/my-food-ai#1917

Finished
52s

PR #1917 (head ccfbdee1) is well-structured overall, with solid locking order in 0181/0182/0189, careful pagination cursor handling, and strong DB test coverage. However, the latest rework in 0190_meal_group_pplx_rework.sql and its TypeScript callers introduced two high-severity bugs (a cross-user data leak and an infinite loop in push delivery) plus four test/rollback mismatches that should be fixed before merge.

High-Severity Issues

Cross-user data leak in profile_meal_group_count_reduction: In supabase/migrations/0190_meal_group_pplx_rework.sql, profile_meal_group_count_reduction(p_user_id uuid) is SECURITY DEFINER and granted to authenticated, but it never checks p_user_id = auth.uid(). Any signed-in user can pass another user's UUID and read their grouped-meal count (including only_me meals). Fix by removing the parameter and using auth.uid(), or enforcing and (auth.role() = 'service_role' or p_user_id = auth.uid()).

Infinite loop in sendDueGroupNotifications: In src/lib/meal-groups/suggest.ts, the for(;;) loop calls claim_due_meal_group_notification(), and when send(notice) returns 0 (for example, a user with group_notify = true and zero push subscriptions, or unset VAPID keys) or throws, it immediately calls release_meal_group_notification_claim(notice.id) which clears send_claimed_at. The next iteration immediately re-claims the exact same row until the serverless function times out, also starving other due notifications. Fix by leaving send_claimed_at set on failure/zero-delivery (so the 15-minute claim window acts as a backoff) and bounding the loop per tick (e.g., max 20 claims).

Broken Tests and Rollback Drift (from 0190)

tests/db/meal-groups.test.mjs contradicts 0190: The test at line 136 asserts that service_role calling suggest_meal_group returns action = 'none' and does not join, while the later test (service-role suggestion joins an open group) still asserts action = 'join' for service_role. With 0190 applied, the second test will fail.

tests/collection-pagination.test.mjs expects the old query: getProfileGridCount in src/lib/posts/grid.ts now calls rpc('profile_meal_group_count_reduction'), but the test still asserts a /rest/v1/meal_group_posts REST call with posts.deleted_at=is.null.

tests/social-group-cards.test.mjs mocks the old RPC: src/lib/social/groups.ts now calls read_social_cards_for_posts, while the unit test fixture only handles read_social_cards and throws unexpected read_social_cards_for_posts.

Rollback SQL and rollback test omit 0190: supabase/rollbacks/0181_0189_meal_groups.down.sql does not drop the 5 functions added in 0190 (meal_group_max_members, profile_meal_group_count_reduction, claim_due_meal_group_notification, release_meal_group_notification_claim, read_social_cards_for_posts), and tests/db/meal-group-rollback.test.mjs only re-applies 0181–0189, leaving subsequent DB tests without 0190.

Medium-Severity Issues

Duplicate work in groupSocialCards: In src/lib/social/groups.ts, readLinks allocates a fresh {groupId, postIds} object per postId, so new Set(links.values()) does not deduplicate by group. When a group's representative is missing from the batch, the stand-in lookup runs once per member in the batch. Deduplicate by groupId (or share one GroupLink instance per group).

Time-bounded owner_mcp_list_meals can drop groups: In 0190_meal_group_pplx_rework.sql, the representative subquery checks photo_screen_allows and p_status but not p_from/p_until. If a group straddles p_from, photo 0 is filtered out by the outer WHERE while photo 1 is rejected because the subquery still selects photo 0.

Minor Cleanups

0190_meal_group_pplx_rework.sql: Add set search_path = '' to meal_group_max_members() to match meal_group_distance_metres() in 0181, and remove the unused m uuid; variable in owner_mcp_get_meal.

PR description: The body still lists Final head: ec7d8eae and migrations 0181-0189, whereas head is now ccfbdee1 with migration 0190.

Show me a fixed version of 0190_meal_group_pplx_rework.sql
How should I rewrite the push delivery loop in suggest.ts
Show me the SQL patch for the data leak security fix
How should I update tests/db/meal-groups.test.mjs
Help me draft a review comment for the pull request
⠦




Ask a follow-up
Search
Computer
Gemini 4 Neon