# Perplexity review mechanics

[Policy](../REVIEW_POLICY.md). [Owner quotes and sources](owner-process-rules.md#perplexity).

The server Firefox's authenticated Perplexity session exposes WebDriver BiDi.
The team endpoint is ws://127.0.0.1:9223/session.
The public PR URL is the input; the head argument binds the receipt.

~~~bash
PPLX_BIDI_WS=ws://127.0.0.1:9223/session node tools/pplx-review.mjs <PR-URL> <full-head-SHA> /absolute/output/review.txt
~~~

The runner captures the answer and reports its exit status. Read the complete
answer and compare findings with the named source head. Record the actual model,
completion state, source-access limitations, failures and saved answer.
A receipt for another head does not describe changed code.

There is no replacement-review ladder or mandatory model family here. RT's Dec 7
load instruction changes concurrency, not the required review. The Dec 12
catch-up order specifies newest first, one at a time alongside new work.
Completed receipts are evidence to reconcile before another submission.

## Current runner behavior

The head can be read with gh pr view NUMBER --json headRefOid -q .headRefOid.
At this source revision, requireCurrentHead checks the submitted head, not a
Vercel deployment status. claimReview observes fresh claims without blocking and
can reuse an existing receipt. The old “Vercel gate / memory refusal / claimed
head” exit-code descriptions are obsolete. Resource scheduling reduces concurrent
jobs; no doc-only change removes executable resource accounting.

The current runner reports 0 for a captured answer, 2 for an automation error,
3 for a search deviation, 4 for model attestation disagreement, 5 for selection
failure and 6 for head movement. These describe the tool, not permission to
replace Perplexity. Even an exit0 capture can be incomplete: inspect the answer.
Record the actual request/answer identity; a picker label alone does not prove
which model answered. A mismatch is reported honestly, without an invented
project-wide model-family restriction.
