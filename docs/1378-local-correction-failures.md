# #1378: local correction failures keep a local category

Base: PR1513 b285904b4808b7a6c98a054c0a0fedaf7be1ef04, because correct.ts differs from currentmain3af30030 by68 lines (+57/-11). No duplicate/main variant is built. Plan685edc2c.

Step0: correct.ts:58 (concurrent message arriving before empty completion) and:63 (missing running-job snapshot) threw MetaApiError(503). drain.ts:44 converted those to stored `meta: analysis request failed.`; failure-message.ts then chose failureAnalysisRefused in both locales. The adjacent local correction-history race at:52 had the same defect.

All three local503 branches now use existing ioError(message, undefined,503). Stored reasons remain their local diagnostics and failureMessageKey selects the existing failureMeal category. Existing EN 'This meal could not be analysed. Please try again.' and JA 'この食事を解析できませんでした。もう一度お試しください。' are reused unchanged; no new wording or Japanese adoption is required. Actual model refusal still throws MetaApiError, stores meta prefix and shows the existing refusal wording. No new category, parsing or protocol.

Retry/fencing unchanged: status503 remains retriable; drain, claim, snapshot predicates id/job + status/running, empty completion post/job arguments, persist functions and SQL are untouched. A PT409 'job no longer owns meal' still finishes the predecessor as superseded without fail_job. Tests verify the same fail_job p_retriable=true at attempts1 and3; database attempt/backoff policy itself is not rerun or claimed anew.

TDD:1378-red-1 catches both named actual correction triggers being stored as meta at attempts1/3 (four failures), while genuine model refusal and superseded fence pass.1378-history-red-1 adds the actual history race at attempts1/3 and catches the same wrong meta reason.1378-green-1 passes focused correction-local-failure, failure-message-i18n and correction-state tests, one worker/192MiB/nice19/core0, shared lock, startload1.67/free>4.25GiB, resource monitor; cleanuptrue. Actual correct handler runs through drainOnce, not a fabricated error throw. EN/JA public translations, private stored reason, no premature persistence, exact fencing and genuine refusal are asserted.

No measurements, wait collection, real model/USDA request, database action, production, full build or full suite. Scripted model refusal only. Reviewer and exact-head Vercel pending; no merge clearance.
