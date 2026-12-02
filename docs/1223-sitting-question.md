# Same-sitting clarification filter (#1223)

After identify and label handling, the worker checks a clarification's extra
food options against the same owner's already logged sitting. A sitting is the
inclusive45-minute window either side of eaten_at; location is not used. Posts
must be non-deleted and different from the current post. Their captions and
current, non-superseded item names supply the food names. The service-role reader
first filters posts by user_id, then reads current items only for those returned
post IDs. A read failure fails the worker visibly instead of assuming a food.

Matching is case-insensitive, on complete word sequences, with a final s or es
removed from each word. Fries matches French fries; rice does not match licorice.
The current meal's named foods are removed from the option set. At least one
extra option must remain, and every extra option must match a sitting food to
clear the question. Empty options and 'No food found' stay unchanged. No food is
added to the current meal and no other post is rewritten. Captions are matched
as recorded text; this rule does not parse negation or infer what was eaten.

The PM adopted D1–D3 in orders/rulings-nine.md:45 minutes/no location, leave
already shown questions alone, deterministic filter/no prompt change. The
filter adds database reads only when a named clarification exists; no model
request, schema migration or background re-check is added.

Validation in progress: six pure/query tests passed after missing-module red
checks. A disposable PostgreSQL/PostgREST test passed ownership, time window,
deletion, current-item and old-question preservation checks. A separate pipeline
test passed the five plan cases using real analyzePost, real persistence RPCs
and intake logic, scripted identify replies, copied nutrient fixtures, a card
renderer replaced by its real readiness RPC, and intercepted web-push delivery.
It verified one identify per case, no extra food, no needs-reply push for the
known sitting, retained questions/pushes for unknown/outside/other-owner food,
and held No-food. The temporary database and synthetic records were removed.

Browser, type, lint, build and reviewer results are recorded with the packet.
The browser fixture uses the actual Home NeedsInputStrip with persisted pipeline
row projections and scripted auth/API. It proves component display, not the
full signed-in Home application, answer/dismiss actions or a physical phone.
No production or real model access is part of this packet.
