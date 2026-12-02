# Japanese failure terminology (#1350)

Nine Japanese catalog values now distinguish loading stored data (読み込めませんでした) from reading a label or barcode (読み取り), and use 修正内容を保存できませんでした for correction-save failures. The PM adopted these nine values on 2026-12-02 at 03:15 UTC. English bytes, keys, placeholders and machine codes are unchanged.

Built from main 3af30030. The prerequisite #1218 slice 6 shipped in PR #1374, squash commit 7ef136cda8d7fcab8971f88079ad1254b984578b, verified as an ancestor. No held-stack code is copied here.

## Approved changes

| Key | Before | After |
| --- | --- | --- |
| support.historyUnavailable | 技術的な履歴を読み取れませんでした。何も送信されていません。 | 技術的な履歴を読み込めませんでした。何も送信されていません。 |
| api.route_077b160e9e33 | 食事を読み取れませんでした | 食事を読み込めませんでした |
| api.route_1e0443a0f2c1 | 食事を読み取れませんでした | 食事を読み込めませんでした |
| api.route_430f651d1ea0 | 食事のスレッドを読み取れませんでした | 食事のスレッドを読み込めませんでした |
| api.route_b91d61a2bc90 | 食事を読み取れませんでした。 | 食事を読み込めませんでした。 |
| postMenu.productCorrectionFailed | 修正を保存できませんでした。 | 修正内容を保存できませんでした。 |
| api.route_57691a365e05 | 修正を保存できませんでした | 修正内容を保存できませんでした |
| api.route_a3e13a2f5f70 | 修正を保存できませんでした。写真の下書きを再読み込みして、もう一度お試しください。 | 修正内容を保存できませんでした。写真の下書きを再読み込みして、もう一度お試しください。 |
| api.route_f050ad5fac73 | 修正を保存できませんでした。 | 修正内容を保存できませんでした。 |

## Validation

The focused red run failed on the previous terminology; the subsequent green run passed all 17 tests. Representative tests execute the existing support-report and correction-sheet render paths in EN and JA, assert the failure sentence after a local failure, and check API message rendering. The existing machine-message contract suite protects English messages and metadata. A byte comparison confirms the entire English catalog is unchanged; the Japanese diff contains exactly these nine leaves with the same key set.

Label, barcode and camera visual-reading language is preserved. Existing label-error goldens retain 「ラベルを読み取れませんでした」; the held wine implementation is not introduced or exercised by this main-based packet.

The focused run used one worker, 192 MiB heap, nice 19, core 0 and the shared heavy lock. Start load was 1.43 with 10.34 GiB available; it completed in about four seconds with cleanup confirmed. No measurements, provider calls, production reads or database changes were made. Vercel supplies the full build gate; local validation is scoped to the focused tests.

Review follow-up: the initial 17-test selection missed the historical API-message-move suite. Its JA expectations failed for two newly adopted values. A focused red run reproduced the failure; adding the two values to its existing approvedCopy overrides preserves the original snapshot. The focused green run passed all four migration tests. The previous 17 passing tests remain recorded; the follow-up changes only test expectations, not catalog or product code.
