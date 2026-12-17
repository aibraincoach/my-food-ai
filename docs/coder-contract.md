# Builder work

[Sourced owner instructions](owner-process-rules.md).
The former seat-written formatting, access, dispatch, freeze, merge-order and
review-substitution restrictions have been removed.

Current work is recorded in the team queue and the item’s plan and result.
Perplexity reviews every code PR on its final pushed head through server Firefox
and WebDriver BiDi: [procedure](pplx-review-procedure.md).

The [team result and closure loop](owner-process-rules.md#team-result-and-closure-loop)
remains in force. Customer-contact safety and Git hygiene are
[baseline boundaries](owner-process-rules.md#safety-boundaries-and-baseline-hygiene).

## Build result template

- Summarize the outcome and give the exact head and PR when applicable.
- Cite the evidence for each done condition in the plan.
- Include the verification list with each required check, its result and its evidence or reason. Record skipped and unrun checks by name.

Keep a JSON run record with the required check names from the plan and the observed results.

```json
{
  "requiredChecks": ["Focused tests", "Live Firefox check"],
  "checks": {
    "Focused tests": { "status": "passed", "evidence": "focused.log records 18 passing tests" },
    "Live Firefox check": { "status": "not-run", "reason": "Waiting for the scheduled browser session" }
  }
}
```

Run `node scripts/format-verification.mjs <run-record.json>` and include the output in the result sent to the planner. Use `passed` or `failed` with an evidence reference, or `skipped` or `not-run` with the reason. A missing required check appears as unverified. An empty requirement list is stated explicitly. The formatter reports malformed records and exits with status 1.
