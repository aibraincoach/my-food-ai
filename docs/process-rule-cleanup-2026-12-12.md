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
| docs/coder-contract.md | no new work within fleet; fixes only in later fleet; owner relay for defects; fixed report phrase; named-head PM merge order gate | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| docs/codex-review-procedure.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| docs/migrations.md | RT written database approval hold on old0081 packet | Superseded: Nov30 delegates production database decisions to PM; Dec12 order explicitly calls for releasing unsupported RT-approval holds. |
| docs/planner-contract.md | RT-approved-plan gate; exact-head PM merge orders; ascending PR order; no stacking; legal-halts-only list; review substitution/non-OpenAI rule; first-item reviewer prohibition; no new defect work; delete every worktree/cache; no images or Playwright; limited test categories | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| docs/pm-contract.md | dispatch-only fenced blocks; 150-word limit; PM filesystem/GitHub ban; no second order in flight; plan review only after all code; extra dispatch/evaluation/named-head merge gates; handover publication restrictions | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| docs/pplx-review-procedure.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/review.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/testing.md | load/memory start gate; separate source-review-before-first-use gate | Superseded: Dec7 rule10 reduces concurrency instead of imposing a load/memory start gate; no exact owner words support the extra first-use review hold. |
| pm-operational-rules.md | The backlog is current every time the owner looks | No direct owner quote for mandatory same-turn Doc editing; removed the timing requirement, not the need for accurate status. |
| pm-operational-rules.md | The backlog holds items only | No direct owner quote for this Doc-only taxonomy or deletion format; removed as a standing restriction. |
| pm-operational-rules.md | "In flight" means the coder has it and it has not merged | Historical fleet definition; removed rather than applying it to the current queue lifecycle. |
| pm-operational-rules.md | An item for the owner is one action in numbered steps | No direct owner quote for exactly one numbered action or screenshot-as-universal-proof; removed that format. |
| pm-operational-rules.md | The PM makes the PM's calls | PM engineering authority retained under the direct Nov30 ruling; removed this broader seat-written formulation. |
| pm-operational-rules.md | A yes or no question gets "Yes." or "No." first | No direct owner quote for mandatory first-word answer and binary plan format; removed. |
| pm-operational-rules.md | The PM never touches the repository or GitHub | No direct owner quote establishing current PM access bans; removed the obsolete role assumption. |
| pm-operational-rules.md | What another agent needs goes in a prompt or the backlog Doc | Historical copy-paste transport restriction; current durable queue is retained, not a ban on shared evidence. |
| pm-operational-rules.md | One reply, one code block, one prompt, one recipient | No direct owner quote for one fenced block or recipient per reply; removed the fixed format. |
| pm-operational-rules.md | An order is the problem in plain words | Nov30 PM engineering authority retained; removed commands/numbering/backstory prohibitions without a direct quote. |
| pm-operational-rules.md | One order in flight, and it carries all the known work | No direct owner quote for silence while an order is active; removed the serialization and correction hold. |
| pm-operational-rules.md | New work reaches the coder only through the planner's sequence | Team planner-to-builder loop retained; removed the extra backlog-first and merge-prompt content prohibitions. |
| pm-operational-rules.md | An order names only what the PM can check | Truthful scoped evidence retained in review mechanics; no direct owner quote for the lookup/format bans. |
| pm-operational-rules.md | An order that reads GitHub state says what to do while the state is unsettled | No direct owner quote for indefinite unsettled-state polling; removed mandatory polling. |
| pm-operational-rules.md | A review order names its scope | Dec5 final-head code review retained; this docs PR explicitly reviewed by Dec12 order; removed blanket docs exemption. |
| pm-operational-rules.md | A merge order names one PR and one full head SHA, after an evaluation the coder did not write | No direct RT Nov14 full-SHA quotation found; extra named-order gate removed per PM verdict point3; team loop retained. |
| pm-operational-rules.md | A merge prompt carries every PR that is ready | No direct owner quote for ascending PR batching or stopping every later merge; removed batch/order restriction. |
| pm-operational-rules.md | Each docs PR merges with its fleet | Expired fleet-specific docs window; removed rather than holding current docs for historical fleets. |
| pm-operational-rules.md | The PM's next action is the next prompt, in the same turn | Team result/planner/PM loop retained; no direct owner quote for corrective-prompt-only turns or mandatory same-turn dispatch. |
| pm-operational-rules.md | The planner evaluates a run once, and the PM owns what comes back | Nov2 changed-code fresh-review rule retained; removed blanket once-only evaluation and lookup bans. |
| pm-operational-rules.md | Check a plan against both contracts and the clock before it reaches the coder | No direct owner quote for this contract checklist gate; removed it, keeping current owner instructions as authority. |
| pm-operational-rules.md | A fleet does not start without a stop time | Nov30 delegates long runs to PM; no direct owner quote for mandatory fleet stop-time admission gate. |
| pm-operational-rules.md | An answer states its point in the first sentence and stops | No direct owner quote for one-sentence reasoning or status-only-on-request; removed fixed communication limits. |
| pm-operational-rules.md | A claim about the coder needs a coder report in hand | Honest evidence claims retained in review mechanics; removed the report-only source restriction, which excludes direct checks. |
| pm-operational-rules.md | Hold the deployment facts, and read the documentation first | Current production/migration/deployment pointers restored in CLAUDE; removed report-only and order-only lookup restrictions. |
| pm-operational-rules.md | Never reorder a tool the owner has named | Dec5 Perplexity and Firefox route retained; removed generic historical tool-order restriction beyond that sourced instruction. |
| pm-operational-rules.md | A handover is prose in the reply | No direct owner quote for prose-only, no-file handover; retained useful packaging without publication prohibitions. |
| pm-operational-rules.md | Text the owner supplies for commit goes in byte for byte | No direct owner quote for commit-first even when supplied text is wrong; removed blanket byte-for-byte commit mandate. |
| pm-operational-rules.md | A claim that a tool is out of quota needs a live attempt | Current route repair used a live failure; removed unsupported same-day/owner-message format as standing policy. |
| pm-operational-rules.md | A check that fails twice on the coder's own driver is reported, and the coder moves on | No direct owner quote for two-failure abandonment or twenty-minute cap; required checks still complete under current direction. |
| pm-operational-rules.md | Checks are sized to the time available | Nov30 PM long-run authority retained; removed automatic substitution based solely on deadline. |
| pm-operational-rules.md | The reviewer reads the review documents first and follows them as written | Dec5 Firefox/BiDi supersedes historical machine/model rules; current procedure describes actual owned-context cleanup. |
| skills/agy-review/SKILL.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| skills/codex-review/SKILL.md | replacement-route eligibility; non-OpenAI author exclusion; retry-count substitution; unsupported session-wide cleanup requirement | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| skills/pm-handover/SKILL.md | fleet-specific docs branch/publication holds; no merge/review action from handover; fixed evidence/packaging gates and access roles | Removed the listed historical restriction under the Dec12 cleanup; current Dec5 review route and PM Dec12 baseline remain. No direct owner quote for this additional restriction was established. |
| skills/pplx-review/SKILL.md | expired Muse/Fleet14/Fleet15 overrides; AGY/Codex substitution ladder; fixed-model and model-family eligibility rules; deployment/memory/fresh-claim gates; mandatory batch/cap policy; owner Chrome/cookie relay; global cleanup requirement; docs no-review exemption | Superseded: Dec5 requires Perplexity/Firefox; Dec7 forbids load-based stops; Dec12 removes unsupported restrictions. |
| docs/pm-contract.md; docs/planner-contract.md | Customer-contact prohibition paragraph | Restored as a customer safety boundary by explicit PM verdict point1; centrally linked from PM/planner contracts, not attributed as a new owner process rule. |
| CLAUDE.md | Secret/branch hygiene and startup skills table | Secret/branch/one-PR hygiene restored in CLAUDE under explicit PM verdict point2; useful skill links retained. |

### Additional removed clauses and retained mechanics

| File | Clause | Disposition |
|---|---|---|
| AGENTS.md | Shared lock, nice19, CPU affinity, one worker, run cleanup | Retained in AGENTS.md as general shared-server operating constraints, with detailed runner controls in docs/testing.md; not a resource-accounting or cleanup release. |
| AGENTS.md | After a killed job, reduce parallelism and never repeat the same launch unchanged | Attributed to RT #1550 in the old startup text. Retained operational intent through Dec7 rule10: reduce parallelism under pressure; investigate the kill and change the failing launch before repeating it. No automatic work stop is introduced. |
| REVIEW_POLICY.md; docs/review.md; skills/pplx-review/SKILL.md | Receipt binding, Real/Not real/Cannot tell triage, fix real findings before merge | Retained in docs/review.md and linked from policy; removing duplicated formats does not waive triage or fixes. |
| Same review documents | Mandatory final Real findings count line and one pass per head | Removed rigid output format and one-attempt wording; existing completed receipts are reconciled before resubmission, and failed automation can be repaired. Changed heads are reviewed. |
| docs/planner-contract.md | Service-layer architecture prescription | No direct owner quotation established for the removed architecture template; removed as a universal planning requirement, not a product code change. |
| docs/planner-contract.md | Mandatory blast-radius section | No direct owner quotation established for the required section format; removed that template, not responsibility to assess consequences. |
| docs/planner-contract.md | Facts-versus-premises section and verification format | Removed the fixed planning format; honest evidence/uncertainty remains in current review mechanics. |
| docs/planner-contract.md | Clause-by-clause plan coverage and prescribed checklist | Removed the fixed admission checklist; the team loop still checks results against each issue's done condition. |

## Kept owner words

The kept excerpts and source filenames are in owner-process-rules.md:
Dec12 owner-only authority; Dec5 Perplexity/nondeferral and Firefox/BiDi route;
Dec7 fewer concurrent jobs, never zero; Nov30 long runs decided by PM and
engineering/database decisions delegated to PM; Oct1 run-to-end plan; Nov2
main-only refresh versus changed-code review. The recorded owner instructions carry authority; descriptions identify their application
and do not create an additional stop/wait/hold condition.

This change modifies documentation only. Product access controls, local
disposable-test endpoint checks and credential handling code are unchanged.
No historical review is counted as completed by this cleanup.

Designer-only screen authority is kept: exact PM source wording and planner09:30 correction are quoted in owner-process-rules.md#screen-design. No undrawn-screen release follows from this cleanup. The old November fleet freeze was removed; no Dec15 freeze release is inferred.

## Scope and review clarification

Customer contact protection and secret/branch/one-PR hygiene are restored as
explicit PM-directed safety and engineering baselines. They are centrally stated
in owner-process-rules.md and CLAUDE.md and linked from all three contracts.
The team result and closure loop remains; the unsupported extra per-order
full-SHA gate does not. Each of the 32 operational entries above was assessed
separately against the Nov30 authority, Dec5 review, Nov2 refresh and current
team-loop sources. The table records the distinction between a retained
principle and an unsupported mandatory format, timing or admission condition.

Cleanup code is unchanged. The current runner, memory scheduler and destructive
maintenance cleanup were read; their behaviors and limitations are documented
in pplx-review-procedure.md. No cleanup script was executed by this docs PR.

The 0081 paragraph removes an obsolete RT-personal-approval hold, not the
engineering task's current prerequisites. The Nov30 engineering/database ruling
and the Dec12 PM order explicitly provide that disposition. No migration is
applied by this PR.

The 174-review scheduling text describes the specific Dec12 task order, not a
permanent project policy. Exact order: “Review them newest first, one at a time,
alongside new work (never instead of it).” That PM order is recorded in the
source path at the top of owner-process-rules.md.

## Public documentation

GitHub reports this repository public. Absolute server paths, internal endpoint
addresses, the private designer artifact address and profane quotations were
removed from these replacement policy documents. Source filenames and faithful
short excerpts preserve provenance. Historical records are not rewritten.
PM dispositions: orders/PM-1669-PROVENANCE-VERDICTS-2026-12-12.md.

The non-restrictive handover evidence, reconciliation, commit/package, CRC,
entry-set/hash verification and manifest steps are retained in the handover
skill. Only fleet/publication/waiting restrictions are removed. Optional AGY
commands remain in docs/agy-review-procedure.md, including run-agy-pr.sh and
manual agy-review.mjs flags; its skill links there. Transient PR1669 merge
authorization is recorded in the PR description, not standing owner instructions.

Final comments: production-write check/restore before restart is retained in
docs/testing.md as data safety. Review capture/triage storage and a head-bound
PR evidence comment are explicit in docs/review.md. The launcher-specific extra
first-use admission gate is deliberately removed; normal code review and runtime
boundaries remain. Short owner quotations are explicitly marked as opening
sentences of longer instructions. Transient catch-up scheduling is confined to
this dated cleanup inventory, not the standing review procedure.
