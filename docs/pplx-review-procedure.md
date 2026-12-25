# Perplexity review mechanics

[Policy](../REVIEW_POLICY.md). [Owner quotes and sources](owner-process-rules.md#perplexity).

The server Firefox's authenticated Perplexity session exposes WebDriver BiDi.
Set PPLX_BIDI_WS to the team Firefox WebDriver BiDi session endpoint.
The public PR URL is the input; the head argument binds the receipt.

~~~bash
node tools/pplx-review.mjs <PR-URL> <full-head-SHA> <output-file>
node tools/pplx-review.mjs --post <PR-URL> <full-head-SHA> <output-file.post.md>
~~~

The runner captures the answer and reports its exit status. Read the complete
answer and compare findings with the named source head. Record the actual model,
completion state, source-access limitations, failures and saved answer.
A receipt for another head does not describe changed code.

The runner requires a Gemini receipt. Check the [current review policy](../REVIEW_POLICY.md)
before submitting a code review. Reconcile existing exact-head receipts before
submitting again.

The submitted prompt is `code review <PR URL>` followed by this line:

> Look for every kind of fault and explain each one fully, with file and line. If a fault involves a real meal id, caption, email address or meal data, report it all the same, but write "[removed]" in place of the value itself.

Before a capture file is written, the runner redacts likely meal ids, emails,
and home paths to `[id removed]` / `[email removed]` / `[path removed]`.
Short hex that `git cat-file` recognizes as a commit is left alone so findings
about commits are not damaged. Made-up UUID-shaped test ids and glued id
fragments are redacted. Captions and food notes cannot be matched safely; the
run does **not** post to GitHub automatically. It writes `<capture>.post.md`,
prints that draft on stdout, and stops. Read the draft locally, fix any missed
literal by hand, then post only after an explicit second command:

~~~bash
node tools/pplx-review.mjs --post <PR-URL> <full-head-SHA> <capture>.post.md
~~~

That post step checks the PR head has not moved and that the draft still carries
a complete Gemini receipt signature.

## Current runner behavior

The head can be read with gh pr view NUMBER --json headRefOid -q .headRefOid.
At this source revision, requireCurrentHead checks the submitted head, not a
Vercel deployment status. claimReview observes fresh claims without blocking and
can reuse an existing receipt. The old “Vercel gate / memory refusal / claimed
head” exit-code descriptions are obsolete. Resource scheduling reduces concurrent
jobs; no doc-only change removes executable resource accounting.

Exit 0 means the runner captured or reused a receipt with a matching source head
and Gemini identity across the named picker, request and follow-up box. Read
the full answer and triage its findings. Exit 2 means automation error, 3 means
search deviation, 4 means missing or mismatched model evidence, 5 means an
approved Gemini could not be selected, and 6 means the PR head moved.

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

The runner reads PPLX_BIDI_WS for its WebSocket connection. Run
node tools/pplx-review.mjs --help for single and batch syntax. Batch mode
accepts exactly N PR URLs after --tabs N, then --out and a directory.
The picker, request and answer must each identify Gemini 4 Hydrogen.
[AGY is currently the binding review route](../REVIEW_POLICY.md).