# PR1556 review rework (source only)

Reviewed source head: 2a789716e4b65f52583bcb747054c9b3f39bb272. Read the entire external capture and run log at shared state/review/pplx-1556-2a789716/. The original completed answer identified Gemini 4 Neon, request preference geminineon, exit 0; it remains evidence for that head only. Neither that capture nor this triage is a new-head review receipt.

Fixed concrete findings:

- Completed-comment signature parsing accepts CRLF without changing any original receipt bytes; old/different heads remain ineligible.
- Sequential batches validate URLs and catch per-item GitHub lookup/spawn errors, write clearly labelled failure evidence (never a completed review signature), aggregate nonzero status and continue later PRs. Child review failures retain the child runner's existing capture.
- Non-finite observed memory/load, scheduling configuration and overflowed computed requirements reduce concurrency to one, without refusing work.
- Parallel pending work stores the exact claimed PR URL/head pair and checks that head before opening its review tab. A new SHA cannot overwrite the claim silently.
- If either normalized model key is exactly geminineon, both must match exactly. Longer wrong slugs such as geminineonpro/lite cannot certify Neon; other models retain the existing heuristic. Raw picker/request/answer labels remain unchanged.

Authored regressions cover CRLF original-body preservation/stale-head refusal, malformed URL plus injected gh failure before later success, child spawn failure, parallel head movement, NaN/infinite configuration/observations and arithmetic overflow, and wrong Neon slugs in both directions. Existing tests continue to cover generic models, completed receipt reuse and exact-head binding. CLI-import refactoring/source-slicing cleanup is deliberately deferred as the low-priority maintainability item.

Tracked caller inspection: tools/pplx-review.mjs imports the scheduler; scripts/pplx-firefox.sh invokes the standalone guard under set -e; tracked documentation references it as a preflight. No tracked caller inspects/requires old exit code 7. Retirement of resource-pressure exit 7 is intentional under RT rule10; the shell continues to its actual authenticated-listener check. Unknown external callers were not inspected or claimed absent.

Verification performed: node --check for changed modules/tests; git diff --check. No tests, browser, model/PPLX calls, services, network, push or PR changes ran. Root still owes focused tests and a fresh final-head external review after inspecting this source commit. Exact head/model checks, truthful receipt labeling and full original answers are retained.
