# #684: failed leftovers photo removal

An explicit Remove action now shows the existing `post.removePhotoFailedRetry` message when durable removal fails. The upload manager already restores the entry after a storage error; the chip keeps Remove and Try again available. The ordinary failed attachment and lost-photo branches share this handler. Successful removal clears the entry and its durable row. Choosing Try again clears any earlier removal alert before retrying. The existing camera-retake cleanup and three-attempt attachment policy are unchanged.

No new message keys, translations, database changes, models, or production operations. Existing EN: “The photo could not be removed. Try again.” Existing JA: 「写真を削除できませんでした。もう一度お試しください。」

## Functional evidence

Both Chromium and WebKit passed the following local component-fixture checks:

| Case | Result |
| --- | --- |
| First attachment succeeds | One attach; media count increases to two; chip clears |
| One 500 then success | Two attaches, one delay, one private failure report; completes automatically |
| Persistent failure, then explicit retry | Three attaches and three separate private reports; one additional attach after Try again succeeds |
| Removal fails, then succeeds | Existing error is visible; entry retained after failure; successful Remove clears it |
| Reopen after removal | IndexedDB remains empty; chip and pending line stay absent |
| Failed chip clearance | Nutrition rows do not intersect chip at 390px or sidebar chip at 1024px |
| JA removal failure | Existing Japanese removal message is visible |

The planner adopted the transient/persistent retry interpretation in plan pin `59bae087e3b8e8861689e8d8ca531dac735ec509165240449e5b9cac867c5d30`. Automatic retry behavior was not changed.

Four EN/JA × kept/lost-photo unit cases failed before the product change because the error was missing, then passed after it. Review then identified a stale alert after Try again; the EN/JA kept-photo assertions failed before the alert-reset change and passed after it. They use the actual upload manager and component with a hook shim, assert that the entry remains, and assert one removal call with no retry/network calls.

The browser fixture uses actual UploadChip, UploadManager, IndexedDB store and NutritionTable, with production layout classes. Actual attachment helpers/RPCs and private failure-log writes run against a disposable local database. Session, encoder and storage transport are scripted. The card-update fixture consumes the real post-created event and reads the database media count. This proves that boundary, not the complete signed-in feed or meal page. Physical phones and production are unproved. All disposable clones, synthetic rows, browser contexts and test containers were cleaned up.

## Running the manual fixture

`tests/browser/leftovers-chip-flow.mjs` requires an owned disposable migrated local API/database, `MFA_TEST_DISPOSABLE=1`, `TEST_OWNER_JWT`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `ONLY_ENGINE` and `MFA_BROWSER_OUT`. Run with the server-only/tsx imports, one test worker and the project resource gate/monitor. It must never target an owner environment. Chromium uses the installed local executable; WebKit uses the existing Playwright container/cache. See the fixture source for local ports and harness paths. It is a manual harness, outside the default test glob.

Evidence and cleanup receipts: `state/build/backlog14/684/STEP0.md` in the OpenRig shared state tree. Chromium cases were completed across four checkpointed runs; completed cases were preserved rather than repeated. WebKit completed all cases in one passing run. Earlier resource stops and fixture errors are recorded separately and are not passing product evidence.
