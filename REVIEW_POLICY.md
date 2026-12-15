# Code review

Review each code PR at its final pushed head. Keep the matched receipt and fix
verified findings before merging.

On Dec 15, RT temporarily directed the team to use [AGY](docs/agy-review-procedure.md)
on a local checkout of the exact head after Perplexity returned Sonnet despite a
Gemini selection. The PM chooses Gemini 4 Hydrogen for routine diffs, Neon for
intense reviews, or Carbon for the hardest cases. Hydrogen is the default.
All reviews use Low effort.
Route review requests to gemini-reviewer@myfoodai.
Internal order: RT-AGY-REVIEW-ROUTE-2026-12-15.md.

The standing [Perplexity route](docs/pplx-review-procedure.md) uses server
Firefox over WebDriver BiDi. Its receipt requires the picker, request and answer
to identify Gemini 4 Hydrogen. The source head must stay current through
receipt posting.

[Receipt and finding triage](docs/review.md) describes the retained mechanics:
read the full answer, reconcile existing receipts, and fix real findings before
merge. The standing scope is code PRs; documentation-only work is reviewed when
specifically directed, as PR1669 is.
