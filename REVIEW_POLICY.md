# Code review

RT prohibits deferring the required Perplexity reviews.
Source: Dec 5 relay in decisions/2026-12-05-perplexity-review-rule.md.

Every code PR receives Perplexity review at its final pushed head through server
Firefox over WebDriver BiDi, per RT’s Dec 5 07:40Z correction quoted in
[owner instructions](docs/owner-process-rules.md#perplexity).

The former Muse override, AGY/Codex substitution ladder, fixed-model rules,
deployment/memory review gates, mandatory batching and owner-browser relay
requirements are removed. [Runner mechanics](docs/pplx-review-procedure.md).

[Receipt and finding triage](docs/review.md) describes the retained mechanics:
read the full answer, reconcile existing receipts, and fix real findings before
merge. The standing scope is code PRs; documentation-only work is reviewed when
specifically directed, as PR1669 is.
