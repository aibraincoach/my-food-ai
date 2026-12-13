# My Food AI

[Current owner instructions](docs/owner-process-rules.md).
[Review route](REVIEW_POLICY.md). [Product documentation](README.md). [Backlog](BACKLOG.md).

Previous dated fleet snapshots and expired overrides remain in Git history.
They no longer form this startup document.

Review skills: [Perplexity](skills/pplx-review/SKILL.md),
[optional AGY](skills/agy-review/SKILL.md), [optional Codex](skills/codex-review/SKILL.md).
[Handover packaging](skills/pm-handover/SKILL.md).
Current PR/issue state is available on [GitHub](https://github.com/aibraincoach/my-food-ai);
dated source-head and deployment observations remain in their original evidence records.

## Safety and Git hygiene

Do not email, SMS, reset passwords, resend verification, send notifications or
sign up on a customer's behalf. This protects customers; it is a safety boundary.
Never commit secrets; use .env.example only for configuration examples.
Branch from origin/main; never commit directly on main. Use one PR per change.
Source: PM Dec 12 provenance verdict, points 1–2, recorded in
[the baseline instructions](docs/owner-process-rules.md#safety-boundaries-and-baseline-hygiene).

The builder sends results to the planner; the PM closes only on the planner's
verdict and required production checks. Every code PR gets final-head Perplexity.
See [the sourced team loop](docs/owner-process-rules.md#team-result-and-closure-loop).

## Current state

Read current main and deployment status on GitHub, and check the deployed
/api/health revision before claiming what is live. [Migration records](docs/migrations.md)
and [deployment records](docs/deployment.md) contain dated observations; their
historical snapshots are not a current production readback. Current item results
and deployment evidence live in the team queue and its linked evidence records.
