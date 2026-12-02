# Safe analysis failures (#1520 and #1379)

Base: PR #1519 at 183864a11fc24b49630080d2a2b6951c8be00382. This PR releases after #1519 and its held prerequisites. No SQL or migration. Two commit series: local deadlines (#1520), then provider normalization (#1379).

## Source investigation

On this exact base, identify, matcher choose, closest-food and estimate use createResponse → metaFetch/fetchWithRetry; they are not direct SDK call sites. SAM calls the configured SDK responses.create, then parses its stream. Injecting the actual installed SDK APIError into the four shared response boundaries reproduced `503 PRIVATE_PROVIDER_BODY` reaching drainOnce's fail_job argument. The old SAM adapter also invented status 500 for errors without a response, while drain discarded status for already classified MetaApiError values.

Five local resolution-deadline throws (three in match.ts, one each in estimate.ts and approximate.ts) used MetaApiError for our own time budget. They now share resolutionBudgetError, an ioError503 with the existing fdc prefix, retaining the existing EN/JA database-busy message and retriable decision. Missing model configuration is also local and uses the existing generic meal-failure message, with no provider request. No dictionary changes or new visible copy.

## One normalized representation

The shared response boundary and SAM boundary normalize provider errors using only an own numeric HTTP status field, or transport with no status. They copy no SDK message, body, class name, path, cause or provider code. A transport carries only the existing classifier's boolean retry decision. ApiError's generic status type permits absent HTTP status while retaining MetaApiError inheritance for existing route429 guards. The existing status classifier, timeout handling, retry limits and superseded-job fences remain.

Only the HTTP factory sets httpStatus, using an observed response status or the SDK own status. Existing logical500/502/503 retry codes for refusal, validation and retry exhaustion remain internal and store the neutral model failure without a status; transport still has no invented HTTP status. Missing configuration remains terminal as before.

The worker stores `meta: analysis request failed with 503.` for a real503, or `meta: analysis request failed (transport).` when no response exists. The same fail_job RPC already writes the job and post reasons atomically; its signature and SQL are unchanged. The existing admin projection reads the stored reason and exposes the status; public readers still select the existing model-failure category by the meta prefix. Genuine model refusals keep that category. There is no legacy parser or message parsing.

Malformed successful response JSON is a sanitized provider-response validation failure, not provider text. Existing fetch-wrapper diagnostic bodies used internally by open-weights negotiation remain internal; they are not copied into the stored job/post reason. Trace rows retain the app's safe error category/status, not the injected provider body.

## Focused evidence and limits

- #1520: four real public-function budget triggers through drainOnce failed red, then passed with the local reason, existing EN/JA visible category and retry flag. First harness syntax error was corrected before behavioral red evidence.
- #1379: identify, choose, closest-food and estimate boundaries injected the actual SDK APIError503. Each checks stored reason safety/status, admin projection, public category and retry. SAM uses its real configured SDK with an offline HTTP503 response. Transport checks cover SDK timeout, abort, reset and terminal TLS, plus absent-status messages containing503 (never parsed). HTTP400/404/408/409/429/500/503 retain their status-based decisions. SAM timeout records transport; normalized429 remains ApiError for route guards.
- Initial shared-boundary red reproduced the leak. Green runs and their exact test lists are recorded externally. The previous correction-failure suite was updated only for the newly recorded status on genuine refusal; its category/retry/fencing assertions remain and pass. Stale-state and installed-SDK timeout suites also pass.
- Missing-configuration identify/SAM tests failed red then passed after separating local config from the provider boundary.
- Runs used the shared heavy lock, one worker,192MiB,nice19/core0, fresh light-job gates and cleanup. No model/USDA calls, production, timed measurements or database mutation. Tests stub the database RPC boundary; they do not re-prove SQL atomicity on a live database. Vercel is the full build gate.

Review follow-up: the reviewer found that logical validation/refusal retry codes were incorrectly presented as HTTP. Three new red tests reproduced refusal/invalid JSON/retry-limit errors. The HTTP-provenance factory fixes that; focused32/32 passed including all provider cases and original correction/fencing regressions. The exact genuine-refusal stored text remains the original neutral model failure.

The stored HTTP form matches held #1377 TypeScript and migration 0080 exactly. Its shared admin-error-codes corpus now includes every #1523 observed HTTP status case plus transport/logical strings, tied to the actual writer by a test. No second post/job status syntax or held SQL edit is introduced.
