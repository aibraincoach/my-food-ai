# December9 publication scope

The current whole-item ship order authorizes merging and publishing the EN/JA pages with privacy@noexcusesfoodapp.tech for privacy questions and account deletion requests. This replaces the older publication holds below. It does not assert that a lawyer, native-Japanese reviewer or designer approved the copy. Reviewer/source/full-suite/final-head external checks and the named production EN/JA page reads remain required.

The existing page qualifies provider/deployment locations and retention rather than inventing a universal guarantee. It states the source-current Only me default, preserves active-share-link semantics, and does not promise an implemented whole-account deletion button or an unimplemented one-year administrator-view audit. The supplied contact is now visible and actionable on both policy pages in both languages. Future account-deletion/default-audience changes must update the corresponding text when that behavior ships.

The earlier checklist below records source provenance and historical gaps; it is not a new permission or proof-stage requirement under the current order.

# #1593 privacy and terms: implementation and evidence checklist

Status: code-grounded EN/JA drafts, **not legal approved**, not native-Japanese approved, not reviewer signed off, not ready for an issue-done verdict. PM arranges legal review and records it; designer layout review is separate. No review-status warning or engineering details were added to signup. Source implementation does not establish production state.

Base: `79a07a20d6042735db9c55d2b9ede7959d4001ed` (`origin/main` at start).
Branch: `feat/1593-privacy-terms`; worktree `/tmp/mfa-1593-legal-pages`.
Queue: `qitem-20261207045750-c5d211125e768369`.
Plan: `state/plan/privacy-terms-PLAN.md`, plus `state/plan/backlog-2026-12-07/PLAN.md` P2.

## Data and processor evidence

Rows were initially checked at the base; the model/provider rows were rechecked against candidate61e10bec source in the follow-up below. Reviewer signoff is deliberately pending, not inferred from builder inspection. No environment files, credentials, live configuration or private records were read.

| Public text / information | Evidence in repository | Review / deployment gap |
|---|---|---|
| Email, credentials, handle, profile photo, language | `src/lib/auth/actions.ts`, `(auth)/_components/SignUpForm.tsx`, `src/app/api/profile/avatar/route.ts`, `0001_init.sql`, `src/i18n/request.ts` | Reviewer pending; Auth retains credentials, not a claim of plain-text storage |
| Photos, captions, comments, corrections, food portions, nutrition and leftovers | `0001_init.sql`, `src/lib/pipeline/analyze.ts`, `src/lib/pipeline/persist.ts`, `src/lib/worker/jobs/correct.ts`, `src/lib/worker/jobs/remainder.ts` | Reviewer pending |
| Drinks and saved meals, estimate feedback | `0040_composer_drinks.sql`, `src/lib/posts/saved.ts`, `0007c_feedback_revision.sql`, `src/app/api/posts/[id]/feedback/route.ts` | Reviewer pending |
| Meal time/timezone and optional GPS location | `0082_atomic_capture_zones.sql`, `0006_post_locations.sql`, `src/lib/location/capture.ts` | Reviewer pending; do not imply raw GPS is shared in meals |
| Follows, requests, audience settings | `0094_follow_visibility.sql`, `src/components/social/SocialSettings.tsx`, `src/lib/social/read.ts` | Reviewer pending |
| Push endpoint and keys; provider receives generic readiness/reply payload and post id | `0012_push_subscriptions.sql`, `src/lib/push/send.ts` | Reviewer pending; no meal details claimed in current push payload; #1465 may change this later |
| Model request/result text, job errors and trace redaction | `0014_model_calls.sql`, `src/lib/trace/record.ts`, `src/lib/admin/stats.ts` | Reviewer pending; image/audio bytes and credentials are filtered from traces, but prompts/results can contain personal meal text |
| Upload failures | `0069_upload_failures.sql`, `src/lib/posts/upload-manager.ts:31` | Reviewer pending; records carry metadata rather than a copy of the photo |
| Optional freeze report: last 20 event entries, browser/build/camera permission | `src/lib/diagnostics/schema.ts`, `src/lib/diagnostics/recorder.ts`, `src/components/support/FreezeReport.tsx`, `0077_freeze_reports.sql` | Reviewer pending; report preview before explicit send |
| Session, language, timezone, local drafts and cached content | `src/lib/auth/session-cookies.ts`, `src/i18n/request.ts`, `src/lib/posts/upload-manager.ts`, `public/sw.js` | Reviewer pending; browser cache is not a server backup |
| Meta Model API: SAM 3.1 (`sam-3.1`), Muse Spark 1.3 (`muse-spark-1.3`), Muse Voice Transcribe 1.0 (`muse-voice-transcribe-1.0`) | Request model literals: [sam.ts:64](../../src/lib/meta/sam.ts#L64), [spark.ts:143](../../src/lib/meta/spark.ts#L143), [label.ts:54](../../src/lib/meta/label.ts#L54), [client.ts:263](../../src/lib/meta/client.ts#L263) (`spark_same_meal` kind), [remainder.ts:8](../../src/lib/meta/remainder.ts#L8), [transcribe.ts:6](../../src/lib/meta/transcribe.ts#L6). [client.ts:30](../../src/lib/meta/client.ts#L30) defaults the API endpoint to `https://api.meta.ai/v1`, overridable by `MODEL_API_BASE_URL` | Builder source names confirmed; reviewer row signoff **PENDING**. These call sites explicitly supply the model ids; endpoint/deployed code, actual enabled provider, processing countries and provider retention/training remain unverified. No live configuration read |
| Optional Baseten-hosted Meta Muse Spark Open | [open-weights.ts:7–13](../../src/lib/meta/open-weights.ts#L7): configured-key guard, `IDENTIFY_OPEN_MODEL` default `meta-models/muse-spark-open-1026`, `IDENTIFY_OPEN_BASE_URL` default `https://inference.baseten.co/v1`; [spark.ts:170–177](../../src/lib/meta/spark.ts#L170) chooses optional open identification and falls back to Meta when unavailable/failed. `src/app/api/profile/identify-provider/route.ts` owns the setting | Builder source defaults/fallback confirmed; reviewer row signoff **PENDING**. Actual configuration, selected account setting/model, processing locations and provider retention unverified. Other source analysis calls still use Meta; no provider guarantee inferred |
| USDA FoodData Central | `src/lib/fdc/client.ts`, `src/lib/fdc/barcode.ts` | Food query, record id or barcode; not a claim that a whole meal/photo or account identity is sent |
| Open Food Facts | `src/lib/fdc/open-food-facts.ts` | Barcode lookup; provider country/processing region unverified |
| Supabase database, Auth and current media path | `src/lib/supabase/server.ts`, `src/lib/media/store/supabase-server.ts`, `src/lib/media/store/supabase.ts` | Project deployment region and backup retention are not in source; PM/operator must confirm |
| Vercel web/server hosting | `vercel.json`, `src/app/api/jobs/tick/route.ts`, app route handlers | Source config names `iad1`; actual function/edge/log locations and log retention unverified |
| Confirmation and recovery email sender | `src/lib/auth/actions.ts` calls Supabase Auth | Exact configured delivery service/location unknown. #1364 config update is separate; do not guess SMTP provider from code |
| Cloudflare R2 transition | `src/lib/media/store/s3-server.ts`, existing media factory remains Supabase at this base | R2 support exists; cutover is separate ongoing work. Text identifies R2 as intended destination, not live-only storage. Update text after proven cutover; region unknown |
| Browser push networks: Apple, Google, Mozilla, Microsoft | `src/lib/push/send.ts` endpoint allowlist | Individual provider location/retention unknown |
| hCaptcha, conditional on configuration | `src/components/HCaptcha.tsx` | hCaptcha script/challenge only when site key is configured; exact enablement/country unverified |
| External sharing services selected by person | `src/lib/sharing/share.ts`, `src/components/MealShare.tsx` | See follow-up below; recipient services can receive the selected link/card. No claim that all meals are automatically sent to them |

## Visibility, deletion and retention

| Statement | Evidence / limits |
|---|---|
| Everyone can be opened signed out; Followers requires approved follow; Only me hidden from other feeds | `src/lib/social/public-read.ts`, `0094_follow_visibility.sql`, `0102_public_meals.sql`, `src/components/social/SocialSettings.tsx` |
| Per-meal audience and default for future meals; earlier-meal change is separate | `src/components/social/SocialSettings.tsx`, `src/app/api/social/settings/route.ts`, `0094_follow_visibility.sql` |
| Active capability link works signed out and remains active when audience narrows; owner can turn it off or replace it (ending the old link). Deletion ends it permanently, including after meal restore | `src/lib/sharing/link-read.ts`, `src/app/api/social/[id]/share/route.ts`, `src/app/s/[secret]/page.tsx`, `0102_public_meals.sql:266` `rotate_narrowed_meal_photos`: narrowing rotates photo capabilities only; deletion clears/enables no link. `configure_meal_share_link` refuses revival of ended link |
| Admin can see meals/captions/activity/reports | `src/app/admin/posts/[id]/page.tsx`, `src/app/admin/page.tsx`, `src/app/admin/freeze-reports/page.tsx`, `src/lib/admin/stats.ts`, role checks in `src/lib/auth/admin-access.ts` |
| Delete hides from normal feeds; restore for 30 days; daily purge queues media cleanup | `src/app/api/posts/[id]/route.ts`, `src/lib/posts/deleted.ts`, `0036_soft_delete_posts.sql`, `0074_soft_discard.sql`, `0092_remove_food_photo.sql`; physical removal is eventual, not an exact deadline |
| Trace eligibility 30 days | Latest owner `0090_nutrition_resolution_facts.sql:899`, not older 45-day rule in `0072_trace_retention.sql` |
| Finished jobs 14 days, failed 60, with live/replay exceptions | `0071_job_retention.sql`, latest `src/lib/worker/jobs/*` usage |
| Cron details 7 days; capped batches | `0073_cron_run_retention.sql`; `0091_daily_retention.sql`/`0098_hourly_model_call_retention.sql` source schedules do not establish live apply |
| Other logs, provider records and backups | No universal erase deadline established. Copy avoids claiming that deleting a meal immediately erases independent logs or backups |

## Gaps requiring completion before publication / done verdict

1. **New-account audience ruling resolved.** Planner 05:17Z row `qitem-20261207051720-6829a02dbfef4311` supersedes the original Everyone-default copy requirement: the page states the default live on publication day, **Only me today**. The EN/JA text now explicitly states that new accounts default to Only me, matching `0094_follow_visibility.sql` and the planner’s live-state ruling. When #1589 publishes the #1583 audience change to Everyone, update this sentence in both languages in that same release. No audience behavior is changed by this branch. Publication review must check the copy against that release’s actual default. Treat #1583/#1589 audience deployment and the EN/JA sentence as one release packet: schema-default/readback evidence, application behavior and policy text must agree before publication. The authored legal regression derives the latest committed `profiles.default_visibility` ADD/SET DEFAULT from migration source and compares both rendered languages; this is a source check, not a production-default receipt.
2. **Administrator access logging.** Plan says every admin view is recorded and kept one year. No corresponding view-audit writer/table/year-retention rule was established in this base. Draft discloses operational administrator access without inventing auditing. Planner must identify the implementation or route it as separate work before that sentence can be included.
3. **Whole-account deletion and private contact.** No self-service delete-account route/button or published privacy contact was found. Draft says no account-deletion button; do not disguise meal deletion as account deletion. PM must provide a real private contact and the actual request procedure, deletion scope/response timing, provider/backup handling and controller identity. Add that contact/procedure in EN/JA before publication. No invented mailbox or public-issue channel for private requests.
4. **Processor locations and identity.** Source names code defaults, not live overrides/regions. PM/operator confirms actual enabled AI providers, Supabase project region, Vercel execution/log locations, Auth email delivery service and location, Cloudflare R2 cutover/location, provider retention/backup details and international processing facts. No credentials need to be disclosed to reviewer. This plan requirement is not complete yet.
5. **External share destinations.** Public draft discloses that selecting Messages, WhatsApp, LINE, X or Facebook sends the selected link/image to the chosen app; their recipients may save it. Provider countries and policies need PM/legal verification.
6. **Legal / translation / design review.** English and Japanese are team drafts. PM records legal review, reviewer signs every data/processor row, and Japanese reviewer checks terminology; designer checks layout. Implementation does not claim any of these happened.

## Route and screen coverage

- `/privacy?lang=en`, `/privacy?lang=ja`, `/terms?lang=en`, `/terms?lang=ja`: public route files, shared layout with language switch and policy navigation, explicit article/main language, responsive existing tokens. Middleware returns before Auth construction for both routes. No account or private content is read by these pages.
- Sign-up: joining agreement links terms and privacy next to the account form.
- Front-page footer: Home has links; signed-out `/` currently redirects to `/welcome`, which also has links. When #1589 public-front-door rebases/merges, retain the footer on its actual signed-out public feed. This branch does not build that feed.
- About: footer links on `/profile/about`.
- Shared meal: footer links on `/s/[secret]` and the public `/social/[id]` meal page (`/m/[code]` destination). Changes are only an import/footer; byline agent owns the author block. Rebase after the byline patch and preserve it verbatim.

## Verification and handoff

**Tests, typecheck, builds, browsers, HTTP, model calls and network/production calls: NOT RUN**, per parent assignment. No credentials/env/private values read. No push, PR, merge, queue mutation or deployment.

Authored `tests/legal-pages.test.mjs`: middleware 200/no Auth/locale sanitization, actual page render in both languages, language/policy navigation and Japanese joining agreement. Updated three existing strict VM dependency maps for the new footer import; no assertions removed. These are authored cases, not passing receipts.

Still owed: actual HTTP 200 signed out for all four page/language combinations, rendered links on signup/front page/About/share (About with disposable account, share with valid synthetic capability), link destinations, EN/JA phone layout and language document checks, final-head focused/full suite, Perplexity, deployment checks as selected by planner. Heavy checks use the shared slot and #1550 B–D is first after sharing production pass. No hours-long operation is proposed or started here.

Reviewer signoff: **PENDING**. Legal review record: **PENDING (PM)**. Planner issue verdict: **NOT REQUESTED / not done** until gaps and required proof are resolved.

Syntax-only verification completed: `node --check` on the three initially changed/authored `.mjs` files; TypeScript `transpileModule` syntax diagnostics on 11 initial `.ts/.tsx` files; `git diff --check` clean. No semantic typecheck or test executed. TypeScript was read from the existing sharing worktree dependency, with no app import or dependency install. Final additional social-footer source is included in the final syntax-only recheck.

Publication-default follow-up: added the explicit Only me sentence in EN/JA under the planner’s 05:17 ruling. Contact, processor-region, account-deletion/procedure, admin-audit and review/proof gaps remain open. No network investigation or functional test was performed for this copy correction.

Reviewer 05:30 correction: removed false EN/JA claim that audience narrowing revokes explicit share links. Verified `0102_public_meals.sql:266–283`: narrowing rotates photo capabilities while keeping the explicit link alive; deletion sets the link disabled and removes its secret material, so restoring a meal does not revive it. Public text now distinguishes those controls and directs the person to turn the link off or replace it with a new link, including the planner’s 05:31 clarification. Authored bilingual rendered-copy regression assertions; not executed. This is a source-text correction, not a change to sharing behavior.


Source-facts follow-up: corrected the checklist label to **Muse Voice Transcribe 1.0**, recorded exact request model ids/endpoint and optional Baseten defaults/fallback above. Existing EN/JA public model names already match these source values, so no public text or application behavior changed. No env/config/provider query, legal opinion or vendor-policy claim was added. Reviewer model-row signoff remains pending. The source-derived audience-default copy case is authored, NOT RUN. It must accompany the #1583/#1589 release rather than asserting that those changes are live. Contact/controller, processor regions, real deletion procedure, administrator audit truth, native JA/legal/design review and all runtime/publication gaps remain open.

## Final-review metadata and source-default follow-up

The completed review of `f73d835d` identified missing route metadata and an English-only language navigation label. Both actual page exports now generate localized document title, description and Open Graph/Twitter titles from the same validated locale as the visible document. The EN/JA navigation label is localized. This adds no legal claims or account/API behavior.

The migration-source copy regression now recognizes quoted identifiers and block comments, and refuses unsupported later profile-default mutations instead of silently keeping an older default. It is a deliberately limited publication check, not a SQL parser or a claim about the live database.

Fresh bounded verification for this source follow-up: 24 focused legal cases passed (0 failed/cancelled/skipped); Next route type generation and full TypeScript check exited 0 with a 2048 MiB heap under the shared lock. Exact logs and final source binding are in `state/build/1593-legal-pages-20261207/metadata-followup-1`. Earlier NOT RUN statements above describe their original source-only stages, not this later verification. No broad suite, application build, browser, provider/model call, production HTTP or publication was performed for this follow-up.

The inline joining-agreement layout is unchanged: actual EN/JA phone wrapping, link hit areas and designer review remain owed. Controller/contact, configured processors/regions, real deletion procedure, administrator-audit truth, native Japanese/legal review and publication/runtime signoffs remain open. The historical `f73d835d` Perplexity receipt is preserved; it does not cover this newer source head. Root coordinates the final-head review and release decision.

Targeted lint initially found the pre-existing literal `English`/`日本語` JSX link text in the touched document. Those unchanged native language names now live with the legal content strings; final targeted lint exited 0. The final affected test/type recheck follows that correction. No lint rule was disabled and no layout was inferred from it.


D05 source-matrix correction (review qitem-20261207115516-ee7513d2f1eafe58): removed unsupported social reactions/リアクション from EN/JA collection copy and the checklist. Scoped searches of src/messages/migrations found no corresponding social reaction writer/table/reader; 0094 implements follows/requests/audiences. Estimate feedback is a separate implemented post_feedback/save_revision_feedback path and remains independently disclosed. This scoped source correction adds no feature and does not establish deployment, legal/native approval or the administrator view-audit/one-year retention chain. Controller/contact, actual providers/regions/deletion and all publication/runtime review gaps remain open. Earlier 522 acceptance source pins must not be frozen as the new source; root owns final changed-head review/types/release.
