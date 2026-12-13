# Owner process instructions

RT is the project owner. These excerpts identify recorded owner instructions;
removed text remains in Git history. Source filenames refer to the team's
records, rather than publishing private server locations.

## Authority

RT requires instructions to come from the owner and be stamped by him.
Source: orders/BUILDER-REMOVE-INVENTED-RULES-AND-PPLX-CATCHUP-2026-12-12.md;
also decisions/2026-12-05-perplexity-review-rule.md (second relay).

## Perplexity

Every code PR receives Perplexity review on its final pushed head. RT's Dec 5
instruction prohibits deferring those reviews. The Dec 12 documentation-cleanup
PR also receives its own review under the explicit PM order.

> use Firefox on your own machine.

RT, Dec 5 07:40Z second relay, decisions/2026-12-05-perplexity-review-rule.md.
Use server Firefox through WebDriver BiDi: [procedure](pplx-review-procedure.md).

## Work under server load

> server load never stops work. When the server is busy, the team runs fewer
> jobs at once, never zero.

RT, Dec 7, orders/RT-RULES-AUDIT-2026-12-07.md;
also rule 10 of decisions/OWNER-RULINGS-2026-11-16.md.

## Long runs

> Long runs are the PM's decision, including the test run, but be very careful because we have a bot that is monitoring the system.

This is the first sentence of a longer warning about resource enforcement.
RT, Nov 30 about 21:15 WIB, rule 7 of
decisions/OWNER-RULINGS-2026-11-16.md. Repository wording that added an extra
owner-confirmation and automatic-skip condition is removed. Instructions supplied
directly to a running session retain their own precedence.

## Engineering decisions

RT delegates engineering and production database decisions to the PM; the owner
is not the engineering approval step. Source:
decisions/OWNER-RULING-2026-11-30-engineering-and-database.md.

## Plans

> A plan should run all the way 100% to the end.

This is the opening sentence of a longer instruction about completing the
plan and doing testing/review at its end. RT, Oct 1, quoted in the previous docs/planner-contract.md (available in Git
history). The newer Dec 5 instruction supplies the required Perplexity route.

## Refreshes

> a head refreshed from main with no code change of its own merges without a new order

> a refresh with a code change needs a fresh review first

RT's supplied Nov 2 backlog snapshot, quoted in the previous CLAUDE.md
(available in Git history).

## Screen design

> Only the designer decides screens.

Source: PM CLAUDE.md, confirmed as RT's rule by the planner's Dec 12 09:30Z
correction. Undrawn screens remain unpushed and unmerged; server and backend
work continues. This supersedes the planner's 09:26Z release. The #1218 language
question and Dec 15 freeze remain with the PM's current direction.

## Team result and closure loop

> When the build is finished, the builder sends its result to the planner, not to the PM.

> The PM closes an issue only when the planner's verdict says it is done

Source: CLAUDE.local.md, “The loop”, steps 4 and 7. Required production checks
also pass before closure. Every code PR receives final-head Perplexity review.
No direct RT quotation for the former Nov 14 per-order full-SHA merge gate was
found in the recorded sources; that extra line is removed under the PM's Dec 12
provenance verdict, rather than presented as an owner quotation.

## Safety boundaries and baseline hygiene

The PM's Dec 12 provenance verdict restores these as safety and engineering
baselines, not as newly attributed owner process rules:

- Do not email, SMS, reset passwords, resend verification, send notifications or
  sign up on a customer's behalf.
- Never commit secrets; use .env.example for configuration examples.
- Branch from origin/main; never commit directly on main. Use one PR per change.

Source: orders/PM-1669-PROVENANCE-VERDICTS-2026-12-12.md, points 1–3.

## Merge action

The builder merges work within the PM's current authorized scope after final-head
Perplexity and correction of real findings; the builder then sends the result to
the planner. The Nov2 refresh exemption
removes the need for a new order only when the refresh adds no code of its own.
This describes the team loop and current PM direction, not a new named-SHA gate.

The source filenames above identify private team records. Public readers can
inspect the excerpts and this change's disposition table, but cannot independently
verify those private originals from this repository. The PM checked their
provenance in the Dec12 verdict; this document does not claim public source access.
