# Perplexity review mechanics

[Policy](../REVIEW_POLICY.md). [Owner quotes and sources](owner-process-rules.md#perplexity).

The server Firefox's authenticated Perplexity session exposes WebDriver BiDi.
Set PPLX_BIDI_WS to the team Firefox WebDriver BiDi session endpoint.
The public PR URL is the input; the head argument binds the receipt.

~~~bash
node tools/pplx-review.mjs <PR-URL> <full-head-SHA> <output-file>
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

mem-guard reads available memory and load, logs its recommendation and reduces
batch capacity to one under pressure or unreadable resource metrics. It does not
refuse work for load. The batch runner rechecks capacity before submission and
closes excess contexts owned by its current wave before continuing sequentially.

The review runner closes its owned contexts on shutdown; an unconfirmed close
sets a nonzero result. It attempts session.end, but currently suppresses that
request's error, so exit 0 alone is not proof of a session-end acknowledgement.
A ten-second hard-exit timer bounds a hung shutdown.

scripts/cleanup.sh is a separate destructive maintenance command, not a mandatory
review step. It terminates processes matching its temporary Firefox profile
pattern and removes temporary profiles owned by the current user. For worktrees
with its name prefix, it fetches main, skips dirty or unmerged trees, verifies the
remote branch tip is merged, then removes the worktree and local/remote branch
with a lease. Inspection/fetch/removal failures stop that cleanup command with
exit 1; they do not create a project-wide work hold. Do not run it against an
active owner browser or as a substitute for run-owned browser cleanup.

## Endpoint, batch and model options

scripts/pplx-firefox.sh checks whether the configured team BiDi listener is
available and prints the PPLX_BIDI_WS export. It does not start Firefox. When a
restart is authorized, use the same authenticated team profile and port with
Firefox's --restore-last-session and --remote-debugging-port options; do not copy
a profile or use the owner's browser. If signed out or challenged, report the
actual state rather than bypassing it.

The runner reads PPLX_BIDI_WS for its WebSocket connection. For batch syntax and
model options use node tools/pplx-review.mjs --help; --tabs N accepts exactly N PR URLs followed by --out and an output
directory. PPLX_MODEL requests an offered picker model;
selection/request evidence is reported separately from terminal answer evidence.
Resource recommendations can reduce the batch to one. A failed automation is
repaired and retried; an existing completed same-head answer is reconciled first.
