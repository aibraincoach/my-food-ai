#1665 privacy/terms source review

Source base10372a537b307e9c1cb30d3d4a297d629bb76d89. This changes existing legal
text and adds links, not a screen, data permission or account-deletion feature.
EN/JA new paragraphs and link labels live in src/lib/legal/content.ts; the
reviewer must compare the Japanese meaning with the English, including every
conditional claim. Existing terms content/medical-estimate safeguards remain.

## Current primary provider policy

Read on2026-12-12 through public primary HTTP/text sources, not an authenticated
provider console or a seat's owner browser. Root retains its own Firefox check.
No API keys, deployment settings, provider-account tier or credentials were read.

- [Meta current terms](https://dev.meta.ai/legal/terms-of-service), §5.1 Standard:
  “will not use Content submitted in a request to the Standard Services to train Meta Models”.
  §6.1 Contributor permits “may use your Content to train”. These are conditional
  on service designation; the app's current designation is not established here.
  §4.4 includes retention for flagged content and security/policy review. The page
  therefore uses neutral linked handling language, not an unconditional no-training
  claim. Account/administrative Customer Data is distinct from meal input/output
  Content; their protections must not be conflated.
- [Meta data commitments](https://dev.meta.ai/legal/commitments) distinguishes
  Standard from Discounted content. Its terminology differs from current terms;
  neither proves the current account/model tier. Links let users read current rules.
- [Baseten Security Practices](https://www.baseten.co/security-practices/), updated
  December10,2026, Processing of Customer Content: “does not use Customer Content
  for model training, fine-tuning, or improvement of any algorithms.” Retention
  depends on product/feature/configuration; ZDR has exceptions. No blanket zero
  retention or unverified app configuration claim is made.
- [Baseten DPA](https://www.baseten.co/dpa/), September15,2026, §4/§9 and agreement
  scope: customer processing and deletion terms, subject to the actual agreement.
  The copy does not turn those terms into an instant-erasure promise.

## Application evidence

| Claim | Actual source |
|---|---|
| Meta default endpoint; OpenAI SDK is a transport client, not evidence of an OpenAI service | src/lib/meta/client.ts:31 and:112 |
| SAM3.1 and MuseSpark1.3 | src/lib/meta/sam.ts; src/lib/meta/spark.ts:148,178–182 |
| VoiceTranscribe1.0 | src/lib/meta/transcribe.ts:6–8 |
| Optional MuseSparkOpen/Baseten only for identify | src/lib/meta/open-weights.ts:7–13,31–37; spark.ts optional branch |
| No source user-path OpenAI/NVIDIA API endpoints | src endpoint/import scan; the sole OpenAI SDK constructor passes META_API_BASE_URL. Environment overrides were not queried. |
| No listed third-party ads/analytics tracker integration found | src +package.json scan for GA/gtag/GTM/PostHog/Mixpanel/Segment/MetaPixel/Sentry/Hotjar/VercelAnalytics hosts/packages. This is scoped source evidence, not proof about third-party providers' own telemetry. hCaptcha/security and hosting are disclosed separately. |
| First-party attribution DOES exist, so blanket 'no tracking code' would mislead | src/lib/sharing/attribution.ts:3–4,25; attribution-landing.ts:13–14; attribution-auth.ts; auth/actions.ts and join-actions.ts. Cookie30days; accepted account attribution is separate stored data. New copy says no third-party advertising/analytics trackers and discloses this cookie. |
| Current storage default Supabase; no internal migration promise belongs in policy | src/lib/media/store/write-server.ts:10–12; supabase-server.ts. R2 adapter is conditional future capability. Planner supplies the current unconfigured-R2 deployment fact; no live configuration probe here. Copy says Supabase stores photos, not that no other copy could ever exist. |
| Meal restore/purge30days, asynchronous media cleanup | supabase/migrations/0036_soft_delete_posts.sql:61–79 |
| Trace retention30days supersedes old45day rule | supabase/migrations/0090_nutrition_resolution_facts.sql:899–903; 0098 changes hourly schedule only |
| Ordinary finished jobs14days/failed60days, retained-dependency exceptions | supabase/migrations/0071_job_retention.sql:2,32–36 plus full candidate exclusions |
| Scheduler details7days/bounded batches | supabase/migrations/0073_cron_run_retention.sql:12–27;0091_daily_retention.sql |
| No live whole-account-delete button/source route | src UI/API inventory; account deletion #1603 is separate/unmerged. No claim that it is live. |
| Existing contact unchanged | LEGAL_CONTACT_EMAIL in src/lib/legal/content.ts:10; published existing footer |

## Superseding mailbox instruction

Planner instruction forwarded by root06:27 explicitly WITHDREW the mail test.
Keep existing published contact; do NOT send mail. PM owns delivery verification.
No mail sent, mailbox read or delivery claim. The original row's mail-test condition
is historical, not a new code/merge gate. No provider/production/Auth/browser test
was performed by this author. Full suite/final PPLX/production ENJA checks remain
root-owned. The legal source-copy tests establish rendering and boundaries only.
