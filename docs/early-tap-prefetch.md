# Early Home tap and route prefetching

The measured Home links no longer start Next's automatic viewport prefetches. They keep normal navigation and use a shared first-interaction signal, two animation frames and browser idle before manually warming their routes. Browsers without requestIdleCallback use the next task after those frames. Post links, their comment action and the phone/desktop tab links and back-to-Feed link share this behavior. Explicit prefetch=false on unfinished posts remains an opt-out. A later focus or pointer entry can warm an invalidated route deliberately. The currently displayed route is skipped.

Automatic prefetch remains false after warming. A router.refresh therefore cannot restart these links' automatic fetches. The client effect only follows its stable href, opt-out and router dependencies. An IntersectionObserver limits initial warming to visible links, and visibility/geometry is checked again after idle. Offscreen cards, hidden desktop navigation and later mounted offscreen pages do not warm. Unmounted links cancel their pending initial warming. Without IntersectionObserver only deliberate focus/pointer intent warms routes. No readiness owner, photo navigation, feedback gesture or unrelated startup effect changes.

The initial PASS was withdrawn after the input-start and fixture mismatch were discovered. The planner ordered one like-for-like20-card comparison, rule6229a003, native pointerup to frame/content plus next RAF. The3 completed BASE post-content trials are reused; BASE frame-only trials are a new metric, HEAD post trials record both, and Search content is measured3+3. No outlier is dropped. Final raw values, medians, collection times and load gates are reported in the locked-run result; the planner assigns the verdict. WebKit/real-phone remain unproved.

## Superseded initial baseline on main 360a5696

Three corrected dual-probe trials, each a fresh Chromium browser/context, touch viewport390x844/DPR3, no GPU, loopback without network throttling:

|Trial|Tap to visible open-frame, next RAF opportunity|Tap to decoded open-frame photo, double RAF|
|---|---:|---:|
|1|42 ms|273 ms|
|2|65 ms|192 ms|
|3|55 ms|111 ms|

Those displayed values started at the JavaScript handler, excluding queued input. They do not establish native-input first-frame latency. Prefetch work did: tab and post RSC prefetches begin during Home startup. A detail refresh produced one route RSC plus five header-marked prefetches (current post, Home, Search, Days and Profile) in each earlier completed trial. The change removes that measured speculative work from the initial interaction; the after measurement uses a full 20-card first page to check that offscreen cards do not prefetch. The baseline used one card; this workload difference is disclosed.

The product initially reads six cards (Home SSR and Feed fallback), then paginates in batches of20. The local after stress build changes only the SSR read limit to20, records before/after source hashes, and restores that source after compilation. Nineteen synthetic local cards share the existing approved photo object. No product page-size change is included.

The earlier three decoded-photo-only figures (844/369/138ms, split across two bounded pieces) remain separate. They include image fetch/decode and are not first-frame reaction measurements. The planner approved exactly three corrected dual-probe baseline trials; none of those completed trials is replayed.

CPU profiles cover Home readiness through the early tap. Major sampled work includes React DOM mutation traversal and effect mounting (compiled chunk55acea9a, um/iC; function bodies match recursivelyTraverseMutationEffects and commitHookEffectListMount in react-dom-client.production.js), fetch, and Supabase callbacks. Raw minified symbols and samples are preserved. No unrelated effect is inferred unnecessary or changed.

Artifacts are in state/build/names-tap-refresh: baseline dual probe1462-proof-6; earlier decoded-only pieces1462-proof-4 and5; raw .cpuprofile, PROOF.json and screenshots. Native tap timestamps and frame opportunities are recorded; these are not physical screen-paint measurements. One existing approved coffee photo is an explicitly synthetic ready fixture following a failed local mock analysis. No new photo publication, model call, SQL migration or production action is needed for the timing continuation. All owned stacks were stopped.

WebKit cannot run on this server (libicudata.so.74 missing); nothing is installed. WebKit and real-phone behavior remain unproved and #1462 stays open for that verification.

## Superseded initial after run on source head769c56a8

The initial handler-start report recorded first-frame opportunities47/27/40ms; decoded-photo opportunities121/51/44ms. Each had zero RSC prefetches before the first tap, zero prefetches for offscreen cards, exactly one detail-refresh RSC and zero refresh-triggered prefetches. Visible routes still warmed later (9/8/9 raw prefetch requests across each complete trial). Actual taps occurred1.56/1.15/1.54s after readiness.

These are three trials split across two bounded pieces:1462-proof-8 completed1+2 before the load monitor stopped3 before its tap;1462-proof-9 ran only3, with one browser, stricter start-load headroom and the unused model server removed. The original resource-stop failure remains unchanged. All stacks, config and probe bytes were restored. That original frame-bound claim is withdrawn: unchanged raw native-event timestamps give58.4/77.8/71.0ms before and113.5/44.5/67.5ms after. The initial before used one card and after used20, so they are not a comparable speed measurement. The request-header observations remain recorded.

The raw aggregate is1462-COUNTS.json and the CPU profiles and inspected screenshots are in the two piece directories. The committed check is tests/browser/early-photo-tap.mjs; its original measurement body matched the executed initial harness; the subsequent correction uses native event.timeStamp for durations and preserves handler-to-frame and input-dispatch delay separately. This source correction does not alter earlier receipts. It requires APP_URL on127.0.0.1, MFA_TEST_DISPOSABLE=1, explicit MFA_SCENARIO_OUT containing SEED.json, test credentials from scripts/lib/session.mjs, and a disposable seeded app stack. PLAYWRIGHT_MODULE and PLAYWRIGHT_CHROMIUM_EXECUTABLE select the local installation. MFA_TAP_AFTER=1 asserts the20-card/head conditions; MFA_TRIAL_START resumes only unfinished trials. It records native tap and frame timestamps, request headers, CPU profiles, and partial failures. No browser run is repeated merely to commit this launcher-path adaptation.

## Locked native-input comparison on the same20-card fixture

Measured UI: HEAD26ed784cb092a019c21073142e88b181e9d5904c (source769c56a8), BASE360a56965ab863e3e10e03f407c0c66d867fc61d. PR1512 stays draft. All required samples complete. No sample/outlier dropped; no product fix follows without PM decision. Verdict belongs to planner.

|Metric, native pointerup → next frame opportunity|BASE trials1/2/3 (ms)|HEAD trials1/2/3 (ms)|BASE median|HEAD median|
|---|---|---|---:|---:|
|Post open frame|207.1/463.2/162.6|54.9/59.6/60.2|207.1|59.6|
|post content|1867.6/1844.4/1801.0|1629.3/1434.8/1834.9|1844.4|1629.3|
|search content|779.8/392.5/480.7|780.2/850.1/798.7|480.7|798.7|

Post navigation median changes −11.66%; Search navigation median changes +66.15% (+318.0ms). HEAD post-frame values54.9/59.6/60.2ms are all below100ms. I leave PASS/FAIL against the fixed rule to the planner.

All sample times/load/handler/dispatch fields and raw receipt links are in state/build/names-tap-refresh/1462-LOCKED-RESULT.md. BASE post-navigation samples were explicitly reused; new BASE early-frame-only samples and paired HEAD samples preserve the approved split. Search first-response is information only. No completed sample was repeated or outlier discarded. Search had2 pre-tap prefetched requests per BASE trial and0 HEAD. Load and collection times differ, so the proposed cause is an inference. The planner assigns the final verdict.

## Variant A: tab intent prefetch (PM7600c2ee)

Phone and desktop tab links prefetch the pressed route immediately on pointerdown. Touchstart is the fallback when PointerEvent is unavailable, so the same touch does not issue both handlers’ prefetch calls. Caller handlers and cancellation, current-route skipping and explicit opt-out are preserved. Post and back links retain the deferred path; refresh still cannot enable automatic prefetch. This variant includes the documentation and native-timestamp correction above. Its one authorized run is three HEAD Search navigations and three HEAD post-frame taps against the preserved BASE values. No Variant A measurement has run yet.

## Variant A result and conditional Variant B

The authorized Variant A run completed exactly once: post-frame49.2/63.1/47.2ms (median49.2), Search903.2/786.5/819.1ms (median819.1, +70.40% against BASE480.7). Search had one intent prefetch before pointerup in each case; it did not meet the10% limit. All raw cases and time/load/dispatch fields remain in1462-VARIANT-A-COUNTS.json. Capacity holds resumed only missing trials.

PM7600c2ee therefore releases Variant B. Only the visible Search tab can additionally warm once after two animation frames and browser idle, before any interaction. A shared pending/done flag prevents duplicate phone/desktop scheduling; sessionStorage records the completed warm-up across reloads in that browser session. Unmounted/hidden anchors cannot warm. The existing pointer intent and deferred paths remain; automatic prefetch staysfalse and stable effect inputs do not schedule again on refresh. The sole authorized comparison is complete below; no third variant or extra run is planned.

## Variant B measured result

Measured UI34864624, same20-card fixture and preserved BASE values, native pointerup to nextRAF. Post-frame51.4/79.2/52.3ms, median52.3 vsBASE207.1. Search-content527.2/910.9/449.8ms, median527.2 vsBASE480.7 (+9.67%, +46.5ms). Every sample is retained, including910.9ms. The margin to10% is small and variance is visible; the planner assigns the verdict.

Search prefetches started1383.7/1349.9/835.7ms after readiness in the three post-frame trials. Search navigation trials had2/1/2 prefetched requests before pointerup. The second Search trial had only one and the910.9ms navigation. Timing is not uniform, and this is not a causal attribution. Full handler/input-dispatch values, load gates, collection timestamps and raw request headers are in state/build/names-tap-refresh/1462-VARIANT-B-RESULT.md and1462-VARIANT-B-COUNTS.json. All six cases completed once across capacity-gated pieces31–34; no completed case was replayed.

The session marker means a reload in the same browser-tab session does not repeat the idle warm-up even though the router cache is empty. These fresh-context measurements cover cold first load, not reload behavior. Blocked sessionStorage falls back to once per module lifetime. WebKit, real phones and physical paint remain unproved. Existing refresh header receipts are retained; no refresh replay or new product change followed this result.

## Last authorized post-content check

The PM separately authorized exactly three final post-content samples on UI34864624, reusing build11 and the same20-card fixture and content marker as BASE. Native-pointerup values1689.8/1853.5/1930.2ms give median1853.5ms versusBASE1844.4 (+0.49%), under the PM's fixed2028.8ms limit. The third sample's105.8ms input-dispatch delay is included, not removed. Raw handler, native, time and load fields are in1462-B-CONTENT-COUNTS.json and1462-LAST-CONTENT-RESULT.md. Capacity holds resumed only missing cases35/36/37. All owned stacks and source/config were restored. No further runs or variants follow; the planner judges the full result and merging needs the PM's exact-head order.
