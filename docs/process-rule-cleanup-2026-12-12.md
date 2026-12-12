# Dec 12 process-rule cleanup

Scope: active startup, contract, operational, review, skill and testing/rollout
instructions. Dated evidence and incident reports remain evidence; they do not
supply standing authority. Git history preserves the replaced text.

## Removed instructions

| File | Removed instruction | Disposition |
|---|---|---|
| AGENTS.md | automatic long-run skip; extra written-confirmation gate; uncertainty means mandatory skip; probe/enforcement wording stronger than quoted owner rule | Superseded: Nov30 says long runs are the PM’s decision; Dec12 removes extra confirmation/automatic skip wording. |
| CLAUDE.md | expired 2026-Nov fleet freezes and holds; Muse-only override; docs-review exemption; fallback ladder; named owner-order gates and role-access assumptions | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| REVIEW_POLICY.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/coder-contract.md | no new work within fleet; fixes only in later fleet; owner relay for defects; fixed report phrase; named-head PM merge order gate | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| docs/codex-review-procedure.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| docs/migrations.md | RT written database approval hold on old0081 packet | Superseded: Nov30 delegates production database decisions to PM; Dec12 order explicitly calls for releasing unsupported RT-approval holds. |
| docs/planner-contract.md | RT-approved-plan gate; exact-head PM merge orders; ascending PR order; no stacking; legal-haltes-only list; review substitution/non-OpenAI rule; first-item reviewer prohibition; no new defect work; delete every worktree/cache; no images or Playwright; limited test categories | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| docs/pm-contract.md | dispatch-only fenced blocks; 150-word limit; PM filesystem/GitHub ban; no second order in flight; plan review only after all code; extra dispatch/evaluation/named-head merge gates; handover publication restrictions | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| docs/pplx-review-procedure.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/review.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/testing.md | load/memory start gate; separate source-review-before-first-use gate | Superseded: Dec7 rule10 reduces concurrency instead of imposing a load/memory start gate; no exact owner words support the extra first-use review hold. |
| pm-operational-rules.md | The backlog is current every time the owner looks | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The backlog holds items only | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | "In flight" means the coder has it and it has not merged | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | An item for the owner is one action in numbered steps | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The PM makes the PM's calls | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A yes or no question gets "Yes." or "No." first | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The PM never touches the repository or GitHub | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | What another agent needs goes in a prompt or the backlog Doc | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | One reply, one code block, one prompt, one recipient | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | An order is the problem in plain words | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | One order in flight, and it carries all the known work | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | New work reaches the coder only through the planner's sequence | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | An order names only what the PM can check | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | An order that reads GitHub state says what to do while the state is unsettled | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A review order names its scope | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A merge order names one PR and one full head SHA, after an evaluation the coder did not write | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A merge prompt carries every PR that is ready | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Each docs PR merges with its fleet | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The PM's next action is the next prompt, in the same turn | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The planner evaluates a run once, and the PM owns what comes back | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Check a plan against both contracts and the clock before it reaches the coder | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A fleet does not start without a stop time | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | An answer states its point in the first sentence and stops | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A claim about the coder needs a coder report in hand | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Hold the deployment facts, and read the documentation first | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Never reorder a tool the owner has named | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A handover is prose in the reply | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Text the owner supplies for commit goes in byte for byte | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A claim that a tool is out of quota needs a live attempt | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | A check that fails twice on the coder's own driver is reported, and the coder moves on | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | Checks are sized to the time available | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| pm-operational-rules.md | The reviewer reads the review documents first and follows them as written | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| skills/agy-review/SKILL.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| skills/codex-review/SKILL.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| skills/pm-handover/SKILL.md | fleet-specific docs branch/publication holds; no merge/review action from handover; fixed evidence/packaging gates and access roles | Removed under Dec12 unclear-origin instruction: this entry supplied a paraphrase/incident reference, not RT’s exact words. |
| skills/pplx-review/SKILL.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |

| docs/pm-contract.md; docs/planner-contract.md | Customer-contact prohibition paragraph | No exact RT quotation established in these paragraphs; Dec12 unclear-origin removal applies. This is not permission for customer contact. |
| CLAUDE.md | Secret/branch hygiene and startup skills table | No exact RT quotation established for standing policy. Existing harness confidentiality instructions are unchanged; useful skill links restored. |

## Kept owner words

The complete kept quotations and source paths are in owner-process-rules.md:
Dec12 owner-only authority; Dec5 Perplexity/nondeferral and Firefox/BiDi route;
Dec7 fewer concurrent jobs, never zero; Nov30 long runs decided by PM and
engineering/database decisions delegated to PM; Oct1 run-to-end plan; Nov2
main-only refresh versus changed-code review. The quotations carry standing authority; descriptions identify their application
and do not create an additional stop/wait/hold condition.

This change modifies documentation only. Product access controls, local
disposable-test endpoint checks and credential handling code are unchanged.
No historical review is counted as completed by this cleanup.

Designer-only screen authority is kept: exact PM source wording and planner09:30 correction are quoted in owner-process-rules.md#screen-design. No undrawn-screen release follows from this cleanup. The old November fleet freeze was removed; no Dec15 freeze release is inferred.

## Scope and review clarification

The removed customer-contact paragraphs and secret/branch hygiene language are
also included in this inventory: their former text had no verified exact RT
quotation attached. Removing a repository paragraph is not authorization for
customer contact or secret disclosure, and changes no higher-priority harness
instructions or product access control. Cleanup in the actual verification
runners remains intact; no shared resources were deleted by this docs PR.

The 0081 paragraph removes an obsolete RT-personal-approval hold, not the
engineering task's current prerequisites. The Nov30 engineering/database ruling
and the Dec12 PM order explicitly provide that disposition. No migration is
applied by this PR.

The 174-review scheduling text describes the specific Dec12 task order, not a
permanent project policy. Exact order: “Review them newest first, one at a time,
alongside new work (never instead of it).” That PM order is recorded in the
source path at the top of owner-process-rules.md.
