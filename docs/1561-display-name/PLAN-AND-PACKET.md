# #1561 source candidate and unnumbered SQL draft

Base: origin/main 79a07a20d6042735db9c55d2b9ede7959d4001ed. Planner P4 / qitem-20261207045751-19374e716e6f4fea. No migration apply, SQL connection, browser/runtime/model request, deployment or PR mutation is authorized by this source candidate.

People can set, change or clear an optional display name from Profile using the existing Sheet, Field and Button. The name appears alongside the handle in Profile and People search. Matching remains partial and case-insensitive, including Japanese names; handle URLs do not change. Existing components/tokens provide the provisional layout; designer refinement remains separate.

## Source boundaries

The app route authenticates first, accepts only one display_name field, and invokes a session-owned RPC with no supplied target user id. The service validates input and the persisted reply. C0/DEL/C1 controls are invalid locally and in an explicit C-collated DB range (NUL is already forbidden by PostgreSQL text); DB23514check violations map to invalid-name/HTTP400 rather than503. Missing RPC/column, malformed replies and denied writes fail visibly; no fallback write or retry. Profile reads and People search depend on the new schema and must not deploy first. Search responses project only handle/avatar_url/display_name.

Proposed limit: 80 Unicode characters, not UTF-16 code units, trimmed and normalized to NULL when empty. SQL enforces this on direct writes as well as the RPC using a trigger/constraint. Display names are a single line. Database whitespace trimming mirrors JavaScript trim, including Japanese ideographic space. No existing profile, role, audience or meal is rewritten; optional names begin NULL.

The 0094 search RPC already makes all profiles discoverable to signed-in people, independently of private meal audiences. This draft preserves that exact account eligibility, auth gate, literal wildcard escaping, 30/minute limiter, 20-row cap and opaque avatar addresses; it only adds the name match and return field. The social_person RPC keeps its resolver/count/follow rules and adds the name. Shared identity markup includes an explicit spoken/text separator between display name and handle. Owner-only profile RLS and 0100 role-change guard are untouched. Future anonymous-account exclusion is a separate feature and must be reconciled if it lands first.

Meal, public-meal and private-link SQL/DTOs do not gain display_name. The private-link read DTO rejects unexpected display-name fields by projection before the page/metadata consumer sees them. User-written captions are preserved. Generic profile fields are not spread onto meal/share previews.

## Exact unassigned SQL draft

`docs/sql/1561-display-name.draft.sql` is outside supabase/migrations and deliberately has no numeric allocation. 0103 is not reserved. At the apply turn, the planner checks the live applied tip, main and open PRs, assigns the next free number, and binds the final bytes in a reviewed packet before any PM-ordered apply.

Draft: add nullable profiles.display_name, normalization trigger and constraint; authenticated session-owned setter; replace search_social_people(text) and social_person(text) with the extra return field. Return types require DROP/CREATE in one transaction, without CASCADE. Before replacement, the draft captures exact pg_get_functiondef, owners, raw/effective ACL grant graph, default privileges and both dependency directions. It refuses inbound/extension blockers, guards the known0094body hashes, and rechecks definition/owner/ACL before each DROP. After CREATE it restores captured owners and every effective ACL entry/grantor/option, with bounded grant-dependency ordering and exact equality before commit. CREATE defaults are stripped from the new setter/normalizer except creator-owner rights, then setter receives only authenticated EXECUTE. Global defaults must be unchanged. These are source guards, not live-state proof. No index is proposed for the leading-wildcard search; it retains the current bounded/rate-limited query shape, and query-plan/performance review is owed.

Packet work still owed: snapshot pg_get_functiondef, ACLs, owner/role RLS policies and grants, trigger/constraint catalog and affected dependencies; verify no concurrent definition drift; rehearse clean apply and DB tests, then exact readback. Preserve original function/ACL definitions for restore. A rollback must preserve any newly entered display names; do not drop their column/data as an automatic undo. Coordinate return-shape restoration with app rollback. This file is not an apply or restore instruction.

## Authored checks and Done limits

- Unit cases: editor set/change/clear and failure retention/invalid input, EN/JA trimming, clearing, Unicode boundaries, control/invalid input, service roundtrip and fail-closed replies, identity rendering and escaping, owner route/auth/no foreign-id input, no-store and RPC failures.
- Existing search harness updated for the explicit name field; new cases cover EN/JA query, narrow projection and missing-schema failure.
- Four additional main-only ACL rehearsal cases (MFA_1561_ACL_REHEARSAL=1, before schema apply): different original owner/delegated grantor/options under broader CREATE defaults, dependent-view refusal, body-drift refusal and post-snapshot ACL-drift refusal. They execute the actual draft within a rolled-back transaction, not source-pattern assertions.
- SQL cases: direct-write trimming/constraints, set/change/clear/readback, foreign-owner denial, EN/JA partial matches, literal wildcard handling, anonymous denial, original limiter and audience matrix, unchanged preview privacy.
- Private-link DTO regression supplies an unexpected private display-name field with name on/off and confirms it never reaches the page/metadata input. Existing share-page tests remain untouched to avoid conflict with the separate byline follow-up.

The four ACL cases skip unless MFA_1561_ACL_REHEARSAL=1 on a main-only disposable schema BEFORE draft installation. The other four new SQL cases skip unless MFA_1561_DRAFT_SCHEMA=1 AFTER the reviewed draft is installed. A skip is not a pass or Done verdict. The original17expanded cases remain, with1C1/error-mapping case,2heading-text cases and4ACL cases added (24total); none has been executed. Only syntax/diff/JSON checks are permitted in this source pass.

Still owed: SQL/ACL review and migration assignment/packet; actual DB tests plus existing 0094 visibility suite; browser set/change/clear and reload, EN/JA search/profile evidence; privacy checks; final-head full suite, type/build, Vercel and Perplexity, reviewer/planner verdict. This candidate is not deployable or done before those gates and the schema dependency are handled.

Review follow-up: no number is assigned and the SQL remains outside supabase/migrations. The separate guarded restore/preflight packet must be regenerated and pinned for this new candidate before any local/production operation. Old app first on rollback, then restore old RPC shapes/ACLs while preserving entered names, the column and its safeguards. ACL grantor-role switching/default semantics, SQL parsing, dependencies and restore remain UNREHEARSED and may fail closed until a reviewed local proof exists.
