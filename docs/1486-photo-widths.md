# Shared photo widths

This app-only pass builds on #1494. It adds no migration and does not edit held writers. The upload encoder stays unchanged: original JPEG up to4096px at quality0.85, feed JPEG up to1920px at quality0.85. Original-size changes are #1496; several analysis readers currently use the full original.

Public and private photos now share stored widths320,640,1080,1200,1600. Files are named `{n}.sharp-v2-{width}.webp`; public URLs include `_v2_` and owner routes use `sharp-v2-{width}.webp`. Both select the same width candidates and share one persisted object. The first photo uses320px; normal candidates are640/1080/1200/1600. The source bounds, owner/deleted/secret guards, caller Storage key pairs, timeout, byte/pixel budgets, and immutable caching remain.

The1040/1560 near-duplicates and the private ephemeral1x resizing reader are removed. Old reader names have no fallback. The media cache version changes so obsolete private entries retire; durable privacy controls stay. User-triggered photo cleanup enumerates current files and retired sharp-v1 files only for deletion. It never reads or regenerates retired encodings. Existing production objects are otherwise untouched by this pass.

Keep1200: the preliminary approved coffee fixture comparison measured76910bytes for three1200copies versus124362bytes at1600, about38.16% less. This is a width-specific comparison, not the total meal saving. The final comparison measures the same encoded files after the same viewport/density choices and reports every stored object, including unchanged originals/feed JPEGs and the card. No saving is claimed for unviewed lazy copies.

## Feed JPEG readers

- Before this pass the private legacy1x route read `.feed.jpg` and rendered an ephemeral WebP inside1920px. That reader is now removed; private photos read shared original-derived widths.
- Public photos and former private2x/3x photos already read original-derived stored widths. Feed, detail, grid, Days and saved readers now use that same width set on either URL branch. `feed.ts`'s `.feed.jpg` key is an internal map key, not an image fetch; legacy meal cards keep their own signed card path.
- The Deleted recovery list still signs and displays `.feed.jpg`. Its optional session/worker cache warming remains.
- Upload reconciliation reads both files to compare bytes. Attachment copies copy both files. Publication/nutrition SQL still requires both `storage.objects` entries. Staging and legitimate photo cleanup retain both filenames.
- Identify, SAM, label reading, corrections, leftovers and re-analysis read originals, not feed JPEGs. Their inputs are unchanged.

## Production cleanup is separate

Old immutable sharp-v1 files may remain, including1040/1560 copies. Original and feed files must be excluded from any width cleanup. Before a later PM-ordered cleanup: obtain a bounded object inventory by version/width with exact paths/count/bytes; join each path to current media and deleted/staged reservations; decide whether to back up the reproducible width files; then review bounded deletion batches with receipts. No production count or deletion was made here.

The prior #1475 Q5 read counted12 possible orphan objects using a path-pattern proxy. It did not return their exact paths, references or ages. They therefore require a separately ordered inventory and reference/age checks; the count grants no deletion authority. No claim that they are safe or that this pass reclaimed their bytes.

The local measurement uses the approved1600×1200 photo `A small cup of coffee.JPG` by Julius Schorzman, CC BY-SA2.0: https://commons.wikimedia.org/wiki/File:A_small_cup_of_coffee.JPG and https://creativecommons.org/licenses/by-sa/2.0/. Views are unchanged, rotated180degrees and mirrored, encoded through the actual app encoder. This is one source, not three phone originals; absolute bytes are fixture-specific. Source/derivative hashes and the before/after manifests are in `state/build/storage-1486-1492/`.
