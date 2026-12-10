# Meal report data and disabled mail worker

This data-only PR contains the owned report API, immutable server snapshots, food-record grouping RPCs, the existing feedback API integration and a disabled mail outbox/worker. Report sheets, admin pages, new visible controls, service-worker actions and changed push text are deferred to their named designer frames. Existing components, catalogues, push sender and service worker are unchanged. The complete screen candidate is preserved on the earlier PR branch.

## Data contract

Only the authenticated owner of an undeleted ready meal can report its current model comment and exact nutrition fingerprint. The RPC locks the meal and checks the selected current item. Callers cannot supply snapshots, user identity, recipient, timestamps or nutrient values. The bounded API accepts a request UUID, model/fingerprint, kind, current target, reason and a note of at most280 Unicode code points. Reusing a request ID requires the identical body.

Snapshots whitelist stored consumed-portion foods, calories/macros, totals and missing counts. Leftovers remain separate and are not subtracted again. Duration/free-queue facts are null because no inspected source proves them. No direct authenticated report writes; owner/admin read rules are explicit, while outbox access is service/admin only. Hard account/meal deletion cascades these private records.

Food groups use stored source identities: decimal USDA, five-digit MEXT, OFF GTIN and owner-scoped personal barcode records. Names, item UUIDs and mutable current matches do not establish a historical record identity. Unresolved sources remain separate kind buckets. Total reports contribute one association per recorded food; item reports contribute only their selected food. Report counts and food-association counts differ by design.

Existing save_revision_feedback keeps its current API and current-revision check. Down votes enter the report transaction with reason none; down/up/down restores the requested vote while reusing the same deterministic report and outbox. No report screen is introduced.

## Schema and worker order

0116_meal_reports.sql is the next current migration and must be applied/read back before application deployment. The migration raises the existing worker format from 2 to 3 and revokes service access to unversioned claim entry points. Old workers fail before claiming any new work; already claimed jobs may finish. Queued work waits for the compatible deployed dispatcher, whose client supplies format 3. There is no new configuration flag or polling activation phase. Application rollback retains reports/outbox rather than deleting submitted data. Native tests execute the three historical *.UNRUN.sql files inside rolled-back disposable UTF8 transactions; the filenames are historical, test logs establish whether a particular head was executed.

The report_mail job has NULL post_id and payload outboxId. Begin/finish RPCs serialize reservations on the meal, persist a token and30-second lease before handoff, and fence completions. An expired transmitting attempt becomes delivery_unknown. Accepted/uncertain outcomes hold the rolling per-meal ten-minute gate; they never retry automatically. Explicit nonacceptance retries the same outbox at most three times with30/60-second backoff. Later reports append even when coalesced/suppressed; an attempted email DTO is frozen.

## Mail remains disabled

SAME_AUTH_SENDER_VERIFIED=false is hardcoded, not enabled by environment-field presence. The disabled path reads no credential fields and records not_configured without provider calls. Config names are REPORT_MAIL_SMTP_HOST, REPORT_MAIL_SMTP_PORT, REPORT_MAIL_SMTP_SECURE, REPORT_MAIL_SMTP_USER, REPORT_MAIL_SMTP_PASSWORD, REPORT_MAIL_FROM and RT_REPORT_EMAIL. No values belong in source or evidence. Actual Auth-sender mapping, recipient binding, reviewed activation, replay of retained not_configured outboxes and a real inbox receipt remain separate delivery work on the owning item.

The transport uses verified implicit TLS or mandatory STARTTLS before AUTH, one recipient, MIME base64, bounded replies and an eight-second whole-transport deadline. Plaintext parser fragments are cleared at the STARTTLS boundary. SMTP250 proves provider acceptance only; lost acknowledgement after DATA is delivery_unknown. No raw reply, credential or address logging. The DTO excludes reporter email/ID, sessions, photos, source URLs and model payloads, and redacts address-like note text. The future admin link is retained in mail data but its screen is not shipped here.

## Verification limits

Pure controls cover actual API parsing/body bounds, immutable consumed-number DTOs, canonical worker retry provenance, no duplicate send after lost completion acknowledgement, SMTP classification and STARTTLS fragment isolation. Native controls cover ownership/RLS, stale/idempotent reports, food grouping, legacy vote replay, disabled outboxes, tokens and retry state. Full-suite and native execution evidence is recorded per exact head outside the repository. This slice makes no screen, SMTP activation, provider receipt or whole-issue acceptance claim.
