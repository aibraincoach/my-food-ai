# Review

[Owner instructions](owner-process-rules.md#perplexity) require Perplexity on every
code PR’s final pushed head through server Firefox over BiDi.
[Runner mechanics](pplx-review-procedure.md).

A saved answer identifies the reviewed head and actual returned model.
Findings are checked against source; a failed attempt is recorded as a failed
attempt. Existing captures remain evidence for their named heads.

Read the complete final-head answer. Classify each finding as Real, Not real or
Cannot tell, with source evidence; fix real findings before merge. Report unresolved
uncertainty accurately. A saved receipt binds the PR, full head, answer and actual
completion/model evidence. Reconcile an existing completed receipt before
submitting the same head again; an automation failure without an answer is not a
completed review. A changed head receives a new review. These are the current
receipt/triage mechanics, rather than a fixed report format or one-attempt limit.

The owner's standing review scope is code PRs. Documentation-only PRs receive
review when specifically directed, including this cleanup PR; no new universal
docs-review mandate or blanket exemption is inferred.

Keep the completed capture and finding-by-finding triage in the item's durable
team evidence directory; post a PR comment linking that evidence and naming the
full reviewed head, verdict and remaining uncertainty. Preserve failed attempts
as failures beside the completed receipt so a successor can audit the result.
