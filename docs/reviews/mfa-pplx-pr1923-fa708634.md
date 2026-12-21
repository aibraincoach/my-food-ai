Head at submission: fa70863442d1320e939636fbfb3e712d181a7367
Model proof: model_preference = geminineon
Model selected (picker item): Gemini 4 Neon
Exact-prompt request matches: 1
Completion observation: {"network":false,"suggestions":0,"streaming":false,"uiTerminal":true,"uiFollowups":5,"stableScope":"main-through-followups","stableAnswerPolls":6}
Elapsed since Enter: 77.9s
Elapsed since tab open: 88.8s
Prompt submitted: code review https://github.com/aibraincoach/my-food-ai/pull/1923
Completion evidence: ui-finished-followups-and-stable-answer
Model evidence: submitted request model_preference = geminineon

Answer
Links
Images
3:23 PM

code review 
 aibraincoach/my-food-ai#1923

Finished
57s

PR #1923 (0195–0196, Round 106 gaps) shouldn't merge yet. I found one failing test, a missing rollback, regressed error handling, and a few UI-state bugs. I read the 29-file diff (+816/−155) and checked it against the head SHA fa70863. I did not run the code or the tests.

The only check on the PR is "Vercel Preview Comments". No test or typecheck CI ran, and the test-plan boxes are unchecked. The PR state is unstable.

Blockers

A test in this PR fails. parseReplyBody({body:'x',mediaId:'bad'}) now returns {body:'x', mediaId:null}, because an invalid mediaId is silently dropped. The updated test in tests/meal-engagement.test.mjs still lists that input among the cases that must return null. Either reject bad ids or remove the case.

The mediaId regex lets bad ids through to Postgres. /^[0-9a-f-]{36}$/i accepts 36 dashes. That value passes validation and then fails the uuid cast, so the RPC returns a 500 instead of a 400. The comments route already uses isUuid, so the replies route should use it too.

There is no rollback for 0196. Only 0195…down.sql is included. 0196 adds post_replies.media_id, a new add_meal_reply signature, read_meal_replies returning media_id, and read_meal_reply_media_ids. It also drops the old 2-argument add_meal_reply. The PR body claims a rollback exists, but it covers only 0195.

Undo error handling regressed. undoJoin lost its catch, which used to leave the toast visible so the user could retry. The new undoMake and the day-page split handler have no catch either. A failed split or leave now becomes an unhandled rejection with no feedback.

"Make one meal" may now always report failure. make() throws unless the group response contains groupId or group_id. The route returns whatever groupMeals(...) returns, and this diff doesn't show whether that includes the id. If it doesn't, the group is created on the server but the sheet shows an error. Confirm the shape of groupMeals.

Behavior bugs

The active-photo effect re-runs on every render. In OutlineOverlay, photoOnly is a fresh array each render and is in the effect's dependency list. Every render re-dispatches meal-photo-active. That resets composerMediaId to the active photo and overrides the "×" clear in MealReplies. Memoize it, or depend on mediaId and total instead.

The first event can be missed. OutlineOverlay's effect fires on mount, possibly before the Thread and MealReplies listeners attach. The initial photo may therefore not be selected until a re-render.

The owner can't clear the photo scope. In Thread, onClearMedia={mealOwner?undefined:…} hides the "×" for the owner. The owner is the only person who sees this composer, so every owner comment on a multi-photo meal is photo-scoped. If that is intended, the clearAboutPhoto string is dead for owners.

Photo numbers go stale after a removal. photoOrder is computed on the server and never updated. After media-removed, "About photo N" labels and the strip dots drift from the visible order. The FK uses on delete set null, so comments on a removed photo silently become unscoped.

The "added to your meal from {time}" toast can show the wrong time. readMealFrom reads eaten_at of postIds[0], which isn't necessarily the earliest post. On any error it falls back to new Date(), so the toast shows the current time.

A null total can render as 0. parseSuggestion uses Number(row.dayTotalKcal), and Number(null) is 0. A null total would render as "0 kcal".

The day-total line may double the unit. formatDayTotalLine builds `${kcal} kcal` , but formatCalories may already append the unit. The new test stubs that function, so it can't catch this.

/api/days?date=…&tz=… and day.totals.calories are used but not defined in this diff. I didn't confirm they exist with that shape.

Database and security

The presence threshold is duplicated. The 90 s value is hard-coded in the SQL (app_open_at < now - 90 seconds) and also in APP_OPEN_HEARTBEAT_MS. isAppOpenForNotify is not used in production code, so meal-group-app-presence.test.mjs tests a helper the real path never calls. The two values can drift apart.

claim_due_meal_group_notification is replaced in full. This is safe only if the copy matches the current function on main apart from the one new predicate. The rollback re-creates the same body, so a drift between the two would go unnoticed. Diff it against the latest migration that defines it.

The heartbeat adds database writes. It updates profiles every 45 s per visible tab. Check for triggers or realtime publications on profiles (such as updated_at) that would turn each ping into extra writes.

A skipped notification waits for the next tick. When the app is open, the claim is skipped and the question stays pending. That fits the copy "only when the app isn't open". It also means the push can arrive well after the 30-minute mark.

The media ownership check is correct. append_post_comment and add_meal_reply require the photo to belong to the post or to its meal group. read_meal_reply_media_ids is gated by can_view_post. Both RPCs are granted correctly (service_role and authenticated), and the old overloads are dropped in the same transaction.

A rolling deploy is safe on the old call shape. The old 2- and 3-argument calls resolve to the new functions through the default null parameter.

Minor

GroupedFeedMedia leaves a blank cell for two photos. The hero spans a 3×2 grid, and a 2-photo group leaves the bottom-right cell empty.

useDeviceTimeZone returns an empty string before hydration. The grouped meta line falls back to summaryLine first, then swaps, which causes a visible flash.

The keptLine timeout isn't cleaned up on unmount. It is also duplicated in two components.

Silent coercion of a bad mediaId. An invalid id makes the comment unscoped instead of returning an error. That is defensible, but inconsistent with the 400 returned for bad text.

Thread now gets readOnly={!owner} instead of true. With the secondary provider present, the value comes from secondary.data.isDrink, so this probably has no effect. It matters only if the secondary data is absent.

The PR is 29 files across two migrations. It would have been easier to review as two PRs, one for presence and one for photo scoping.

I haven't posted anything to the PR. I can submit this as a GitHub review if you want.

Post this review as a comment on PR 1923
Show me the details for blocker 5
How should I fix the mediaId regex issue
Write a migration down script for 0196
Draft a reply to the author addressing these issues
⠴




Ask a follow-up
Search
Computer
Sonnet 5.5