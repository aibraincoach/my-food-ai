# Leftovers snapshots (#1560)

Each accepted leftovers photo describes what remains of the served meal. It
replaces the previous accepted snapshot; it does not deduct another amount from
an already reduced serving. Per item, consumed + leftovers must equal served,
and leftovers cannot exceed served. Unknown nutrients and trace markers stay
unknown or trace. Fully uneaten food recovers retained same-food nutrition from
its own revision history, without a provider lookup.

A response must affirm both `matches_meal` and `clear_photo`. A refusal, unclear
photo, unrelated photo or excessive quantity does not write a new meal revision
and is not retried as a photo-recognition failure. Current integer leftovers
storage also refuses fractional or out-of-int4 quantities instead of rounding
them into consumed calories. Fractional served quantities remain supported when
the remaining quantity can be represented exactly.

The owner removes a leftovers photo from its existing menu without a third
confirmation tap. Food-photo confirmation remains. The DELETE request reads a
private state snapshot, prepares retained quantities, and commits under post,
item and nutrition locks with an opaque SQL version check. Removing a photo
that never applied changes no item or nutrition bytes. Removing the last applied
photo restores the latest surviving accepted snapshot, or the served meal if
none remains. Changed food identity or unavailable historical evidence refuses
rather than inventing nutrition.

The transaction uses the shared remainder writer and publishes ready before
returning. It queues no nutrition rebuild or model call. Cleanup and rendering
of the already-committed numbers into a new card are separate maintenance work;
stale cards are removed. The authenticated asynchronous leftovers-removal path
is retired; food removal and correction undo keep their own existing paths.

## Visible changes and copy

No new menu item, badge, screen or confirmation. The extra leftovers confirmation
is removed. Existing removal failures use `post.removePhotoFailedRetry` (EN:
“The photo could not be removed. Try again.”; JA:
「写真を削除できませんでした。もう一度お試しください。」). Food-photo409 retains
`post.lastFoodPhoto`; a leftovers409 uses the retry sentence.

The existing Thread warning surface uses these sentences, under the PM's Dec10
12:15 copy ruling; add them to the designer readback list:

- Unclear, unrelated or excessive leftovers: `post.failureLeftoversMismatch`.
  EN: “This photo is unclear or does not match the meal. Its leftovers have not
  been deducted. Remove or replace this photo.”
  JA: 「写真が不鮮明か、この食事と一致しません。食べ残しは差し引いていません。この写真を削除するか、撮り直してください。」
- Unrepresentable remaining quantity: `post.failureLeftoversQuantity`.
  EN: “The leftovers amount could not be recorded accurately. This photo did
  not change the meal’s totals. Remove or replace this photo.”
  JA: 「食べ残しの量を正確に記録できませんでした。この写真による食事の合計値の変更はありません。この写真を削除するか、撮り直してください。」

The existing generic `post.failureMeal` incorrectly describes the whole meal as
unanalysed, while a prior accepted meal remains valid. The existing removal retry
sentence describes deletion failure, not image mismatch or quantity storage.
Neither accurately describes these two new refusal cases. No new copy is used
for ordinary deletion conflicts.

## Deployment and verification limits

Migration0131 admits worker format4 and refuses older formats before claiming
new work. Deploy with the existing worker lease held, zero running nutrition
jobs, bounded lock/statement timeouts, schema-first readback and exact compatible
runtime verification before releasing the lease. No automatic fallback to the
old writer or asynchronous leftovers-delete path is allowed. The selected
operator and native admission/removal rehearsal must pass before applying it.
The earlier0028 rollout document is historical; its cumulative reader is not a
rollback target for snapshot receipts.

The real29kcal case is recorded privately by ID and read-only lineage. It is not
repaired by tests or by deploying this code. Any repair is a separate bounded,
count-first, private-snapshot operation through the shared writer, with original
item/photo fences and before/after readback. Do not infer the correct numbers
from a previous bad photo.

## Accepted snapshots during food/correction rebuilds

A food-photo removal or correction revert chooses the last remaining leftovers
photo with an applied remainder receipt, using the same selector as synchronous
leftovers removal. A newer rejected photo cannot replace it. Rejected-only
photos trigger no leftovers provider replay. The complete physical photo list
still participates in the persistence fence; selection does not hide a changed
photo set. Receipt read failures abort the rebuild.

### Decimal conservation and model-index validation

The served `portion_grams` column is unconstrained SQL numeric; it has no fixed decimal scale to round to. The remainder rule subtracts the integer stored leftovers amount in base10 using the serialized served quantity, and refuses a difference that cannot round-trip through a JSON number. For example10.3g served minus10g leftover publishes0.3g consumed, not the binary floating result0.3000000000000007. The SQL writer's exact mass-conservation equality is unchanged; no tolerance or numeric truncation is introduced. Values already beyond the reader's JSON-number precision remain subject to that exact SQL fence rather than being guessed.

A malformed, noninteger, unknown or repeated model item index is a retryable model-response error500 before any quantity comparison. Only an identified valid item whose remainder lies outside its served quantity produces the existing nonretryable422 photo-mismatch outcome. Existing localized failure keys and worker retry policy are unchanged. Authored decimal native controls cover both text/jsonb writers, actual unconstrained column metadata, exact decimal acceptance and unchanged rejection/rollback of raw binary drift. These added native controls have not yet run for this successor.

### Current-main composition after0125 and0130

The old0119 experiment was fully restored and is not live. Its operator and historical MD5s must not be reused. The release migration is0131, after immutable0125 hidden Japanese-name facts and0130 retention. Both remainder overloads start from their0125 bodies (JSONef66090babaeebe48ea6b75449462691/text205fa6806f9d0b47bc44f183eb1f8cd0). The only added body changes are the whole-snapshot mass predicate and, for structured summaries, explicit owned synchronous-removal job admission. Existing name_ja explicit value/null handling, same-source record metadata and English-name inheritance rules remain. The migration refuses unknown preexisting bodies before replacement and verifies its composed definitions afterward.

Historical0125 generation is bounded before0125 so a future0131 cannot rewrite its source pins or erase snapshot behavior during fresh replay. All other hidden-name writers retain their0125 expectations; the two composed current bodies have separate native digest expectations. Native gates must prove name facts survive replacement and removal plus explicit-null/stale-version controls before a new current-main-bound operator is generated. A source-computed digest is not an installed-catalog receipt. No new operator or live apply is authorized by this integration note; actual composed native proof precedes the successor operator/cutover.
