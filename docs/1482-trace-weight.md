# Local trace weight evidence (#1482)

Migration 0090 is additive and requires the writers after 0084 and 0087. It pins all 16 nutrition writer bodies before replacing them, preserving existing fences and function attributes. Neither held migration is edited. Only the approved retention-function portion is removed from unapplied 0086, including its rollback so that a later rollback cannot restore the obsolete retention rule. Production apply and app release need separate orders; these local results authorize neither.

Nutrition rows now hold selected/copied source, matcher version, name and reference. Uncertified old meals remain hints only. A service-role wrapper commits the open-identify-failed fact with the existing fenced analysis transaction. Prior reuse and meal detail no longer read model_calls. No historical facts are backfilled.

The diagnostic text cap is 512 characters per request/response field after redaction. USDA search/detail/barcode trace responses carry identities rather than food records. Kind, time, duration, chosen ID and error remain separate fields. Trace retention is a plain 30-day rule.

A local scripted meal (100 g raw jackfruit) traversed the real identify, search, choose and trace serialization code on base 8f5c9a98 and the changed tree. Both selected USDA ID 174687. Candidates came from the existing public USDA fixture tests/fixtures/fdc/fried-cempedak.json. All network transports were intercepted; no provider or production requests occurred. This is a deterministic fixture, not a production-size estimate or a complete meal publication benchmark.

PostgreSQL sums of pg_column_size(request_text)+pg_column_size(response_text), using the captured trace text:

| Kind | Before bytes | After bytes |
| --- | ---: | ---: |
| fdc (2 calls) | 1,665 | 466 |
| spark_identify | 2,915 | 725 |
| spark_search | 4,506 | 612 |
| Total | 9,086 | 1,803 |

After is 19.84% of before (80.16% smaller). The 2,048 and 1,024 character candidates retained 38.60% and 31.11%, respectively; the 512 character cap meets the plan's fixture target while retaining the beginning of diagnostic text. This deliberately sacrifices the rest of the text; traces no longer serve product features.

Local SQL checks passed for stored facts, invalid/null field rejection, no backfill, service-only wrapper permissions, atomic fallback, retry stability, copy provenance and stale-job rejection. Applying the down file restored all 21 captured function bodies exactly; both columns disappeared, and reapplication passed. Every local PostgreSQL process was stopped afterwards. Focused prior, redaction, provider, detail and portion checks passed; one provider fixture was corrected to explicitly choose the open provider before asserting fallback.

Detailed receipts: state/build/b-weight/TRACE-BYTES.json, resolution-db-1, resolution-db-2, resolution-roundtrip-1, file-1/2/3/4/7. These are local draft results, pending reviewer and planner checks.
