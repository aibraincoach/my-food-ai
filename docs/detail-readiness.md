# One detail refresh owner (#1429)

PostDetail supplies the server's current meal, item and comment snapshot. DetailRefreshOwner requests the single route refresh for a matching readiness event. OutlineOverlay no longer reads the post or revision to decide whether to refresh. Thread no longer reads post status or requests its own refresh on new model replies or status changes; independent comment notifications still read comments. Server comment-read failures remain visible in the thread without hiding the meal.

Standalone pages subscribe to their exact post id. Desktop details reuse the existing tab observer; the matching detail owner claims the cancelable post-readiness event and the tab observer does not refresh the same page again. Other meals retain the existing Home/feed behavior. There is no timer, debounce or duplicate-request gate.

On a standalone first SUBSCRIBED, a non-final SSR status reconciles once to cover a completion between render and channel connection. An already ready/failed/needs-input snapshot adds no first-subscription RSC. A reconnect following a real disconnect reconciles once because events may have been missed; duplicate SUBSCRIBED acknowledgements do nothing. The existing return-to-tab and same-tab deletion paths remain owned by the detail. Printed content, comments and outline data follow the new server result.

Base: main da7ad23c. Local baseline: one readiness event produced three router refresh calls / three RSC requests on standalone, and four refresh calls / seven RSC requests in the desktop modal. Standalone also read posts twice and the revision once in client preflights. Modal contained the same two detail post preflights plus the legitimate Home question-strip read. After browser measurements remain pending; do not treat unit tests as those measurements.

No SQL, model calls or production work. This PR overlaps OutlineOverlay.tsx, Thread.tsx and PostDetail.tsx in the held stack; whichever merges later rebases and retains its behavior. #1462 follows on main; #1510 stacks separately on #1509.
