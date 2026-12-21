Head at submission: 25fa2e68605f0556b650f5fb1f4d41d05874e125
Model proof: model_preference = geminineon
Model selected (picker item): Gemini 4 Neon
Exact-prompt request matches: 1
Completion observation: {"network":false,"suggestions":0,"streaming":false,"uiTerminal":true,"uiFollowups":5,"stableScope":"main-through-followups","stableAnswerPolls":6}
Elapsed since Enter: 98.3s
Elapsed since tab open: 110.8s
Prompt submitted: code review https://github.com/aibraincoach/my-food-ai/pull/1917
Completion evidence: ui-finished-followups-and-stable-answer
Model evidence: submitted request model_preference = geminineon

Answer
Links
Images
5:57 AM

code review 
 aibraincoach/my-food-ai#1917

Finished
1m 17s

Verdict: Request changes at head 25fa2e68605f0556b650f5fb1f4d41d05874e125 (2 functional bugs, 2 minor/rollback gaps). Both blocking issues from the earlier AGY review (owner_mcp_get_feed fetch_lim > 50 and read_social_cards_for_posts anon grant) are resolved in 0192/0193.

Functional bugs
1. Grouped public meals lose the Share button on /posts/[id]

Where: src/lib/posts/items.ts (getPostDetailCore) → src/components/PostDetail.tsx → src/components/PostDetailHeader.tsx

Cause: For grouped meals, memberPosts only selects id,user_id,visibility,eaten_at,caption,status and extraMemberRows omits share_code, created_at, fail_reason, agent_token_id, and agent_tokens(name). Because card is rebuilt from extraMemberRows, card.share_code is undefined. PostDetailHeader gates <MealShare> on post.share_code, so the public share button disappears for every grouped everyone meal on its detail page.

Fix: Select the full FEED_POST_COLUMNS (including share_code, created_at, fail_reason, agent_token_id, agent_tokens(name)) in memberPosts and pass them through extraMemberRows.

2. Splitting a group from post detail omits timeZone

Where: src/components/PostDetailHeader.tsx (splitGroup)

Cause: splitGroup posts {action: 'split', groupId: group.groupId} without timeZone: zone() (unlike undoSplit directly below it). POST /api/meal-groups then defaults zone to 'UTC'. For users outside UTC whose sitting straddles UTC midnight, split_meal_group calls meal_group_sitting(..., 'UTC'), computes a different chain[1] anchor, and records the dismissal against the wrong post—allowing the user to be re-prompted for the sitting they just split.

Fix: Include timeZone: zone() in the splitGroup request payload.

Minor and rollback gaps
3. Rollback script leaks meal_group_prune_empty_group()

Where: supabase/rollbacks/0181_0192_meal_groups.down.sql and tests/db/rollback-meal-groups.test.mjs

Cause: Migration 0193_owner_mcp_feed_merge_remove_dismiss.sql adds trigger meal_group_posts_prune_empty and function public.meal_group_prune_empty_group(). Dropping meal_group_posts cascade drops the trigger, but the function is never dropped in the rollback SQL (and is absent from the gone list in tests/db/rollback-meal-groups.test.mjs).

Fix: Add drop function if exists public.meal_group_prune_empty_group(); to the rollback script and add 'meal_group_prune_empty_group' to gone in rollback-meal-groups.test.mjs.

4. owner_mcp_get_feed can drop a group when position 0 fails photo screening

Where: supabase/migrations/0193_owner_mcp_feed_merge_remove_dismiss.sql (owner_mcp_get_feed)

Cause: The not exists filter skips any member that has an earlier deleted_at is null and status = 'ready' member, without checking public.photo_screen_allows(ep.id, p_actor). If position 0 is screened out, admin_read_content omits position 0 and owner_mcp_get_feed skips position 1+, hiding the entire group (whereas owner_mcp_list_meals and owner_mcp_get_meal both filter by photo_screen_allows).

Fix: Add and public.photo_screen_allows(ep.id, p_actor) to the not exists subquery in owner_mcp_get_feed.

Verified clean

Auth, RLS, and RPC grants: meal_groups and meal_group_posts enforce owner-only SELECT RLS; meal_group_share_links and owner_meal_group_link_cipher are service_role-only; read_social_cards_for_posts is revoked from anon in 0192.

Concurrency and ordering: set_meal_visibility and shift_meal_eaten_at (0189) lock the parent meal_groups row then member posts ordered by p.id, preventing deadlocks and partial updates.

Pagination and push backoff: public_meal_ids (0191) applies the keyset cursor after full_groups resolution; claim_due_meal_group_notification / record_meal_group_push_result (0190) use for update skip locked with bounded retries and backoff; owner_mcp_get_feed (0192/0193) clamps fetch_lim to 50.

Housekeeping: The PR body still references b58f7115d821a23c971e7308704f4c511c15d42f while head is 25fa2e68605f0556b650f5fb1f4d41d05874e125.

Show me the fix for bug 1
Show me the fix for bug 2
Draft a review comment for these bugs
Check the remaining minor issues
Verify the AGY review fixes
⠏




Ask a follow-up
Search
Computer
Gemini 4 Neon