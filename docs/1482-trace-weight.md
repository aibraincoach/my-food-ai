# Local trace weight evidence (#1482)

Migration 0090 is additive and requires the writers after 0084 and 0087. It pins all 16 nutrition writer bodies before replacing them, preserving existing fences and function attributes. Neither held migration is edited. Only the approved retention-function portion is removed from unapplied 0086, including its rollback so that a later rollback cannot restore the obsolete retention rule. Production apply and app release need separate orders; these local results authorize neither.

Nutrition rows now hold selected/copied source, matcher version, name and reference. Uncertified old meals remain hints only. A service-role wrapper commits the open-identify-failed fact with the existing fenced analysis transaction. Prior reuse and meal detail no longer read model_calls. No historical facts are backfilled.

The diagnostic text cap is 512 characters per request/response field after redaction. USDA search/detail/barcode trace responses carry identities rather than food records. Kind, time, duration, chosen ID and error remain separate fields. Trace retention is a plain 30-day rule.

A local scripted meal (100 g raw jackfruit) traversed the real identify, search, choose and trace serialization code on the pre-change base tree and the changed tree. Both selected USDA ID 174687. Candidates came from the existing public USDA fixture tests/fixtures/fdc/fried-cempedak.json. All network transports were intercepted; no provider or production requests occurred. This is a deterministic fixture, not a production-size estimate or a complete meal publication benchmark.

PostgreSQL sums of pg_column_size(request_text)+pg_column_size(response_text), using the captured trace text:

| Kind | Before bytes | After bytes |
| --- | ---: | ---: |
| fdc (2 calls) | 1,665 | 466 |
| spark_identify | 2,915 | 725 |
| spark_search | 4,506 | 612 |
| Total | 9,086 | 1,803 |

After is 19.84% of before (80.16% smaller). The 2,048 and 1,024 character candidates retained 38.60% and 31.11%, respectively; the 512 character cap meets the plan's fixture target while retaining the beginning of diagnostic text. This deliberately sacrifices the rest of the text; traces no longer serve product features.

Local SQL checks passed for stored facts, invalid/null field rejection, no backfill, service-only wrapper permissions, atomic fallback, retry stability, copy provenance and stale-job rejection. The initial down rehearsal restored 21 captured bodies, but that snapshot included the removed 0086 retention definition and is superseded. Corrected down restores the 0072 definition and pins the installed 30-day retention body; corrected-chain rehearsal passed with and without 0086: both fresh replays restored all 21 pre-0090 definitions, including the 0072 retention body, dropped both columns, and reapplied successfully. Both columns are dropped, so rollback destroys their new facts. Every local PostgreSQL process was stopped afterwards. Focused prior, redaction, provider, detail and portion checks passed; one provider fixture was corrected to explicitly choose the open provider before asserting fallback.

Detailed receipts: state/build/b-weight/TRACE-BYTES.json, resolution-db-1, resolution-db-2, resolution-roundtrip-1, file-1/2/3/4/7. These are local draft results, pending reviewer and planner checks.

Diagnostic limit: the cap may truncate serialized JSON. Admin traces retain a readable beginning, but scripts/real-food-match-smoke.mjs may report null for parsed name/output, and scripts/numbers/09-usage.sql may not extract a step from truncated requests. Those diagnostic projections are not complete structured payloads after this change. Kind, time, duration, chosen ID and error stay separate fields.

Corrected-chain receipt: state/build/b-weight/corrected-chain-roundtrip-1/STATUS.json; up sha256 91128fd0d4f59e4525cdf79a00de355af44277b31c0023ab4dc7e4060f468a4d, down sha256 0288396a23fb083e8c6971c8a2b072cac1068c53050a42afb9dce4d030c22fa9. The down guard also pins the new retention body md5 95a66b3748d7c9aa5726f1699de1e439.


Dec 4 rebase integration: #1491 is stacked on #1494's amended 0092 guard. The held 0090 file now contains one private shared identification-fact writer; its initial-analysis entry point and 0095's existing removal entry point lock post before job, matching fail_job/discard/correction. A running job id is required by the facts API; the sole app caller passes job.id. A question deferred by an earlier correction still commits identify model/host/open-failed with its analysis. Initial-analysis replay preserves facts; a no-op removal replay preserves both facts and base.

0095 depends on 0090 and 0092, independently of 0094 (follow visibility, a separate unmerged PR). It strictly rejects a fresh base missing identification and uses the same 8-argument removal RPC, with the existing service-only grant. Its rollback restores 0092's exact body; 0090 rollback must follow 0095 rollback. New 0090/0095 bytes and body hashes need planner-reviewed production read-backs; old approved 0090 bytes no longer describe this candidate. Production order is deployment READY before 0095, with the required bounded zero-count check for completed food-removal jobs in that gap. These notes grant no apply/merge authority. Current SQL behavior and full fresh replay remain unverified until the deferred checks run.
