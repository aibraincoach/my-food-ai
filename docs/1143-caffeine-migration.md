# Unknown item caffeine: file-first migration

0088 permits a null intake amount only on item-sourced caffeine rows with a linked item. Known caffeine amounts retain1–1000 bounds; null water, alcohol and sheet caffeine remain refused. The source-shape constraint and sourceNOTNULL contract remain in force.

Merging this file applies nothing. Production apply requires RT written yes and the PM exact apply/readback order. Apply0088 before deploying PR1458's null-writing app. Do not deploy that app first. The file and local DB test are byte-identical to the reviewed app packet; a separate file-only PR makes the sequencing concrete. Neither issue1143 nor987 is closed by this file merge.

Local proof is tests/db/unknown-caffeine.test.mjs: transaction applies the DDL, syncs240ml coffee with NULL caffeine, rejects null water/alcohol/sheet, then rolls back. No production apply, backfill or data read is authorized here.
