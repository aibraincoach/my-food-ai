# Remove one meal photo

Local implementation from8f5c9a98, independent of the held weight PR1491. Migration0092 reserves0090/91 for that pass. Nothing in this document authorizes production.

Removal uses the owner's existing parent-post lock. Food photos are removable only while another food photo remains; leftovers remain removable. Both use Remove photo, then Confirm. The former delayed Undo removal path is deleted; unmark-leftovers remains a separate action.

A food removal queues fresh analysis of only the remaining food photos, followed by live correction and leftovers replay. The uncorrected result plus the sorted food-photo IDs is stored in posts.removal_analysis_base. A new service-only fenced wrapper commits this base and calls the current text persist_removed_rebuild overload in one transaction. Existing nutrition writers are not redefined. Later leftovers removal and correction undo start from this base, without another food-identification call. A mismatched photo set fails visibly rather than restoring obsolete food.

0092 binds today's production text overload. It refuses the structured0084 overload at apply time. If0084 lands first, the wrapper needs a separate reviewed amendment; this PR never edits0084/0087/0090 or another held body. The migration does not otherwise wait for that chain.

Cleanup removes the original, feed JPEG and all seven sharp-v1 stored widths. Masks belong to the first food photo in the current pipeline; removing it snapshots its mask paths. Fresh analysis uses a job-versioned mask directory so delayed cleanup cannot delete newly generated masks. Retained photos are not deleted.

After commit, the removed slide leaves the feed and own/shared detail readers because its post_media row is gone. A previously cached public /p image may remain available at Vercel's CDN for up to24hours. This gap is accepted by the PM; no cache purge is implemented. No24hour observation run is needed or ordered.

Rollback: revert the app first, preserve the per-meal stored-base data with the database snapshot, then apply the reviewed down file. Dropping the new column discards its replay base; do not treat down SQL as restoration of deleted media. Media removal is confirmed and has no Undo path. Production apply/readback/restore and merge each need their own PM order.

Local validation is recorded in state/build/photos-1484-1485. Focused replay/cleanup tests pass. Database, HTTP route and three-photo own-page checks remain pending while this PR is draft. Real phones and production are unproved.
