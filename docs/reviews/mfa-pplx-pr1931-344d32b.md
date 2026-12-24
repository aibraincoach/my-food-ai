Head at submission: 344d32bf7d3667e42b1acbdd00a5efc77771ffc3
Model proof: model_preference = geminineon
Model selected (picker item): Gemini 4 Neon
Exact-prompt request matches: 1
Completion observation: {"network":false,"suggestions":0,"streaming":false,"uiTerminal":true,"uiFollowups":5,"stableScope":"main-through-followups","stableAnswerPolls":6}
Elapsed since Enter: 86.0s
Elapsed since tab open: 95.4s
Prompt submitted: code review https://github.com/aibraincoach/my-food-ai/pull/1931
Completion evidence: ui-finished-followups-and-stable-answer
Model evidence: submitted request model_preference = geminineon

Answer
Links
Images
Incognito
8:28 AM

code review 
 aibraincoach/my-food-ai#1931

Finished
1m 3s

PR #1931 is well-structured and enforces strong privacy and security boundaries—particularly by verifying client-picked venues against authoritative R2 Overture tiles and keeping venues and post_locations.place_id strictly owner-only. There are a few concrete bugs and edge cases in the rollback migration, UI error/empty states, and draft-publish path that should be addressed before merging .

Bugs and Edge Cases

Rollback migration regresses meal-group map collapsing (supabase/rollbacks/0197_venues.down.sql): The down-migration restores public.map_my_places() to an older version that groups directly by post_locations without collapsing grouped meals to their earliest ready meal_key (introduced in 0186_meal_group_map.sql). Running the rollback would silently break #1810 meal-group collapsing on the owner map .

Misleading empty state when a meal has no saved location (src/components/places/ChooseVenueSheet.tsx): When point is null (for example, tapping "Add a place" on a meal with has_location = false), nearby initializes to [], which immediately renders "No places found nearby. Search by name." Typing a query then fails because search also requires activePoint to be set, only then showing "Tap Where I am now to find places near you." When !activePoint and query is empty, the sheet should prompt the user to tap Where I am now directly instead of telling them to search by name .

Post-mutation refresh failure reports a false move error (src/components/places/MealVenueSection.tsx): In move(), await refresh() runs after the POST /api/posts/[id]/venue succeeds, and refresh() does not catch network errors from fetch('/api/posts/${postId}/venue'). If the follow-up GET fails, ChooseVenueSheet catches the rejection and displays "Could not change. Try again" even though the meal was already moved on the server. Catching the GET error inside refresh() (while still calling router.refresh() in finally) avoids false failure alerts .

Silent venue drop on draft publish (src/lib/posts/upload-draft.ts): After publishAuthoredPost commits, attachVenueToMeal is called best-effort and only logs console.error on failure. If R2 is transiently unavailable or a venue was removed between staging and publish, the meal publishes without the chosen venue and the user is not notified. This is acceptable if intentional for availability, but worth confirming whether a retry or user-facing indicator is expected .

Hook dependency mismatch (src/components/CaptureSheet.tsx): Both the uploadManager.update useEffect and closeDraft useCallback reference effectiveVenue while listing venue (alongside location and locationEnabled) in their dependency arrays. Listing effectiveVenue directly avoids react-hooks/exhaustive-deps warnings .

Security and Privacy

Authoritative venue resolution: src/lib/venues/attach.ts (readPickedVenue) re-reads the picked venue from the R2 Overture tiles by (id, lat, lng) and enforces confidence >= Math.max(0.7, manifest.confidence_min), preventing clients from injecting arbitrary names, coordinates, or low-confidence records .

Owner-only access and CSRF: src/app/api/posts/[id]/venue/route.ts checks sec-fetch-site and origin against authRedirectOrigin, rejects anonymous sessions, and verifies meal ownership via db.rpc('meal_venue', {p_post: id}) before touching R2 or the admin client .

Database and MCP isolation: supabase/migrations/0197_venues.sql enables RLS on public.venues, revokes all access from public, anon, and authenticated, and src/lib/agents/owner-tables.ts explicitly refuses venues, post_locations.place_id, post_locations.place_distance_m, and post_upload_drafts.venue .

R2 store hardening: src/lib/venues/r2-store.ts guards against path traversal (!key.startsWith('venues/') || key.includes('..')), caps compressed tile size at 4 MB (MAX_TILE_BYTES), and src/lib/venues/local-store.ts caps gunzipped output at 16 MB (MAX_UNZIPPED_BYTES) .

Data Pipeline and Operations

Idempotent import and safe upload: scripts/venues/import_overture.py validates CLI arguments strictly before interpolating into DuckDB queries, writes deterministic gzip (mtime=0, sorted by id) via atomic os.replace, and scripts/venues/upload_venues.mjs uploads manifest.json last while refusing partial manifests unless --allow-partial is passed .

Safe refresh semantics: src/lib/venues/refresh.ts refuses partial manifests (partial_manifest), checks the 3×3 geohash neighbourhood to handle slight coordinate drift across releases, and marks absent venues closed via mark_closed_venues without deleting rows .

Verdict

The architecture, SQL transactions, privacy isolation, and test coverage (tests/venues-*.test.mjs and tests/db/venues.test.mjs) are solid . Fixing the 0197_venues.down.sql map_my_places() rollback definition, the no-location empty state in ChooseVenueSheet.tsx, and the refresh() error handling in MealVenueSection.tsx will make this ready to merge.

Show me the fix for the rollback migration
Draft the fix for ChooseVenueSheet.tsx
How should I handle the refresh error in MealVenueSection
Write test cases for these edge cases
Check the rest of the PR for security issues
⠋
⠙
⠹
⠸
⠼
⠴
⠦
⠧
⠇
⠏




Ask a follow-up
Search
Computer
Gemini 4 Neon
Incognito