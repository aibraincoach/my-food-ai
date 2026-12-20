Head at submission: 8449b6f40c6a07b7f97f60f92b590af0bcf8770d
Model proof: model_preference = geminineon
Model selected (picker item): Gemini 4 Neon
Exact-prompt request matches: 1
Completion observation: {"network":false,"suggestions":0,"streaming":false,"uiTerminal":true,"uiFollowups":5,"stableScope":"main-through-followups","stableAnswerPolls":6}
Elapsed since Enter: 172.2s
Elapsed since tab open: 182.9s
Prompt submitted: code review https://github.com/aibraincoach/my-food-ai/pull/1917
Completion evidence: ui-finished-followups-and-stable-answer
Model evidence: submitted request model_preference = geminineon

Answer
Links
Images
4:33 PM

code review 
 aibraincoach/my-food-ai#1917

Finished
2m 34s
Verdict

I'd hold the merge. The PR is large (82 files, +4,504/−194, 55 commits) and the groups work is generally careful, but I found three likely correctness problems and the test evidence is out of date. I read the diff and did not run the code, so the unconfirmed items below are marked.

The head is 8449b6f4. The PR body and every test result in it are for ec7d8eae/ac832720, and the PR body doesn't mention migration 0190. The only check on the head is "Vercel Preview Comments", so no unit or DB suite has run against it.

Likely bugs

Per-batch stand-ins in the profile grid and public feed can show a group twice.

gridPage in src/lib/posts/grid.ts picks the group's stand-in with groupStandInPostId(link, batchIds). That only sees the current raw batch of 25 rows.

A 24-photo group that straddles a batch boundary gets a card on its newest visible member. The same group can then appear again on the next page as its true first photo, because emittedGroups resets on every call.

readPublicFeed has the same shape. It uses link.postIds.find(id => selectedIds.has(id)) over a page of 12, so a group split across two pages renders on both.

getFeed and groupSocialCards already solve this with a group-wide earliest-visible check, so the grid and public feed should use the same approach.

tests/db/meal-group-pagination.test.mjs asserts the grid returns exactly the first-photo ids. That doesn't match my reading of the code, so please rerun it on the head.

The analyze worker no longer joins groups, and the description says it does.

0190 makes suggest_meal_group read-only for the service role. It returns none when a group already exists.

The PR body still lists "service-role join for analyze worker". The comment in analyze.ts ("join its sitting's group or offer the question") is also wrong now.

A photo whose analysis finishes while the app is closed never auto-joins an open group. Joining only happens when the client fires post-ready and calls the GET route.

shift_meal_eaten_at may reject times the old route accepted for ungrouped posts.

It rejects anything later than now + 5 minutes or older than 2 years. The existing UI string says the limit is "more than one hour from now".

validEatenAt isn't in the diff, so compare its bounds with the RPC. If they differ, ungrouped edits will now fail with 400.

Medium issues

Notification retries have no limit. A user with group_notify on but no push subscriptions (or no VAPID keys) gets the same row re-claimed every 15 minutes until it's answered or deleted. sendGroupQuestionPush also swallows non-410/404 errors without logging.

Duplicate push is possible. If mark_meal_group_notification_sent fails after a successful push, the row is re-claimed after 15 minutes. The service worker's tag collapses the duplicate on the device.

Dead code. release_meal_group_notification_claim, due_meal_group_notifications and readDueGroupNotifications are no longer used by production code.

Sitting logic is inconsistent. meal_group_sitting skips posts with a different audience, while day_meal_group_suggestion ends the chain at them. The same photos can get different suggestions depending on the path.

Worker and client can disagree on time zone. The worker uses render_time_zone and the client uses the device zone, so sittings and day boundaries can differ between the two.

groupSocialCards is slow in a bad case. When a group's first photo is unreadable it calls readMember one RPC at a time, up to 200 per group. normalizeMemberCard(card, card.id) is also a tautology, so it validates nothing.

Smaller issues in owner_mcp_get_meal and owner_mcp_get_feed.

owner_mcp_get_meal uses row_number() over () after unnest(members) with no WITH ORDINALITY, so photo order isn't guaranteed.

owner_mcp_get_feed only de-duplicates when the first photo is on the same page. Otherwise members show up individually.

Test and housekeeping issues

In tests/db/meal-groups.test.mjs, one worker case sets request.jwt.claims to null and then sets the role to service_role. The other worker tests set {"role":"service_role"}. auth.role() may return null in the null-claims case, which would raise instead of returning none.

The test "service-role suggestion joins an open group…" now asserts the opposite, so its name is stale.

The gone list in meal-group-rollback.test.mjs doesn't include the five 0190 functions. The rollback SQL drops them, but the test wouldn't catch drift.

docs/reviews/mfa-pplx-pr1917-ccfbdee1.md is a pasted UI transcript, including "Ask a follow-up", "Search", "Computer" and the model picker. Clean it up or confirm that's the repo convention.

en.json defines groupQuestionShort with text identical to groupQuestion, and I don't see it used.

Resolved since the earlier automated review

The earlier Perplexity review (the file in docs/reviews/) was against ccfbdee1. At the current head:

profile_meal_group_count_reduction now enforces auth.uid() or the service role.

sendDueGroupNotifications is capped at 20 claims per tick, and a failed send no longer releases the claim.

The tests for getProfileGridCount and read_social_cards_for_posts are updated.

The rollback SQL and rollback test now cover 0190.

groupSocialCards de-duplicates by group.

owner_mcp_list_meals now applies p_from and p_until to the representative subquery.

The search_path and unused-variable nits are fixed.

Decide whether to fix issue 1 here or in the follow-up PR the description mentions. The follow-up list covers the GET state-change guard, chunked links, the size cap and the deploy order, but it says nothing about the duplicate-group paging.

Check migration 0190 in isolation
Walk through the pagination bug in grid.ts
Verify the analyze worker group join behavior
Draft a review comment for the author
Check the test evidence on the head commit
⠧




Ask a follow-up
Search
Computer
Sonnet 5.5