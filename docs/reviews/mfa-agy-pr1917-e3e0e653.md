AGY code review — PR #1917 (#1810 part 2) at head e3e0e65341b1921e50a83f9747e0ca4e87604484 (delta from 80026a6da09bd95fe1504b3810b026836c65dc0c)

Verdict: REQUEST CHANGES (2 blocking findings, 1 non-blocking note).

Blocking findings:

1. `owner_mcp_get_feed` fails with `22023 Unavailable` for `p_limit >= 13` (including default `p_limit = 20`)
   - File: `supabase/migrations/0192_join_share_pplx_medium.sql:138-139`
   - `fetch_lim := least(greatest(p_limit*4, 20), 200);` is passed to `public.admin_read_content(p_actor, 'feed', p_target, null, p_before, p_before_id, fetch_lim)`.
   - `public.admin_read_content` (`supabase/migrations/0137_photo_screening.sql:321`) rejects `p_limit > 50` with `raise exception 'Unavailable' using errcode='22023'`.
   - Any call with `p_limit >= 13` (including default 20 and `tests/fixtures/owner-mcp.sql:65`) will throw `Unavailable`.
   - Fix: clamp `fetch_lim` to `<= 50` (or loop/page `admin_read_content` in <= 50 chunks) and verify `tests/fixtures/owner-mcp.sql`.

2. `read_social_cards_for_posts(uuid[])` still has `GRANT EXECUTE ... TO anon`
   - File: `supabase/migrations/0192_join_share_pplx_medium.sql:198`
   - `0190_meal_group_pplx_rework.sql:122-123` revoked `anon` and granted only `authenticated, service_role`, but `0192` runs after `0190` and still contains `grant execute on function public.read_social_cards_for_posts(uuid[]) to anon;`.
   - Fix: remove that `grant execute ... to anon;` line from `0192_join_share_pplx_medium.sql`.

Non-blocking note:
- `src/lib/posts/items.ts:188-191` (`getPostDetailCore`): `extraMemberRows` omits `share_code`, `created_at`, `fail_reason`, `agent_token_id`, and `agent_tokens(name)` when building `memberCards` via `toFeedPosts`, whereas `FEED_POST_COLUMNS` includes them. If any of those fields on `card` are read by the detail page for a grouped meal, they will be undefined/null.

Other delta items checked and clean:
- `src/components/MealGroupSuggest.tsx:101-107` (`clearTimeout` cleanup on unmount/re-run)
- `src/lib/posts/days.ts:91-99` (hoisted `seen` + earliest visible representative for TZ midnight straddle)
- `src/lib/posts/feed.ts:513-540` (`getPostCards` earliest visible group representative; `readMealGroupLinks` populates links for all group members)
- `supabase/migrations/0183_meal_group_suggestions.sql:174` (`order by p.visibility, p.eaten_at, p.id` aligns with `meal_group_sitting`)
- `supabase/migrations/0190_meal_group_pplx_rework.sql:118-121,139-143` (`read_social_cards_for_posts` lateral set-returning query; `group_meals` clears sitting dismissal)
- `supabase/migrations/0191_public_meal_ids_cards.sql:5-6,47` (`posts_public_meal_page_idx` + `(p.eaten_at, p.id) < (p_before_eaten, p_before_id)` filter in `eligible` CTE)
- `supabase/migrations/0192_join_share_pplx_medium.sql:155-178`, `src/lib/meal-groups/index.ts:41-43`, `src/app/api/meal-groups/route.ts:57`, `supabase/rollbacks/0181_0192_meal_groups.down.sql:243`, `tests/db/meal-groups.test.mjs` (`split_meal_group(uuid, text)` sitting dismissal on split)
