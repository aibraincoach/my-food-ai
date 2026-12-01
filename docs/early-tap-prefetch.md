# Early Home tap and route prefetching

The measured Home links no longer start Next's automatic viewport prefetches. They keep normal navigation and use a shared first-interaction signal, two animation frames and browser idle before manually warming their routes. Browsers without requestIdleCallback use the next task after those frames. Post links, their comment action and the phone/desktop tab links and back-to-Feed link share this behavior. Explicit prefetch=false on unfinished posts remains an opt-out. A later focus or pointer entry can warm an invalidated route deliberately. The currently displayed route is skipped.

Automatic prefetch remains false after warming. A router.refresh therefore cannot restart these links' automatic fetches. The client effect only follows its stable href, opt-out and router dependencies. An IntersectionObserver limits initial warming to visible links, and visibility/geometry is checked again after idle. Offscreen cards, hidden desktop navigation and later mounted offscreen pages do not warm. Unmounted links cancel their pending initial warming. Without IntersectionObserver only deliberate focus/pointer intent warms routes. No readiness owner, photo navigation, feedback gesture or unrelated startup effect changes.

## Baseline on main 360a5696

Three corrected dual-probe trials, each a fresh Chromium browser/context, touch viewport390x844/DPR3, no GPU, loopback without network throttling:

|Trial|Tap to visible open-frame, next RAF opportunity|Tap to decoded open-frame photo, double RAF|
|---|---:|---:|
|1|42 ms|273 ms|
|2|65 ms|192 ms|
|3|55 ms|111 ms|

The first-frame delay did not reproduce in these Chromium trials. Prefetch work did: tab and post RSC prefetches begin during Home startup. A detail refresh produced one route RSC plus five header-marked prefetches (current post, Home, Search, Days and Profile) in each earlier completed trial. The change removes that measured speculative work from the initial interaction; the after measurement is pending and uses a full 20-card first page to check that offscreen cards do not prefetch. The baseline used one card; this workload difference is disclosed.

The product initially reads six cards (Home SSR and Feed fallback), then paginates in batches of20. The local after stress build changes only the SSR read limit to20, records before/after source hashes, and restores that source after compilation. Nineteen synthetic local cards share the existing approved photo object. No product page-size change is included.

The earlier three decoded-photo-only figures (844/369/138ms, split across two bounded pieces) remain separate. They include image fetch/decode and are not first-frame reaction measurements. The planner approved exactly three corrected dual-probe baseline trials; none of those completed trials is replayed.

CPU profiles cover Home readiness through the early tap. Major sampled work includes React DOM mutation traversal and effect mounting (compiled chunk55acea9a, um/iC; function bodies match recursivelyTraverseMutationEffects and commitHookEffectListMount in react-dom-client.production.js), fetch, and Supabase callbacks. Raw minified symbols and samples are preserved. No unrelated effect is inferred unnecessary or changed.

Artifacts are in state/build/names-tap-refresh: baseline dual probe1462-proof-6; earlier decoded-only pieces1462-proof-4 and5; raw .cpuprofile, PROOF.json and screenshots. Native tap timestamps and frame opportunities are recorded; these are not physical screen-paint measurements. One existing approved coffee photo is an explicitly synthetic ready fixture following a failed local mock analysis. No new photo publication, model call, SQL migration or production action is needed for the timing continuation. All owned stacks were stopped.

WebKit cannot run on this server (libicudata.so.74 missing); nothing is installed. WebKit and real-phone behavior remain unproved and #1462 stays open for that verification.
