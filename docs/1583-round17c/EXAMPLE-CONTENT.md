# Official example content

The ordinary team-owned account is `@noexcuses`; its handle is **not** authority.
Only `service_role` may write `official_example_accounts` (UID + enabled flag),
`official_example_meals` (exact post + owner UID), or per-media credits. Authenticated
self/other updates and anonymous reads/writes are refused. An enabled account,
matching post owner and a credit for every current photo are required. Newly
posted meals from an official account stay out of public discovery until
curated and fully credited; they are never briefly passed off as real-user meals. Turning
the account flag off hides curated meals; it does not convert them into real-user
cards. Handle changes never grant another account the mark. No production rows
are seeded by migration0133.

The existing first-page limit is12 and the existing two-real-meals-per-person
fairness remains. Real eligible meals fill those slots first; credited examples
fill only gaps. With10real+6examples the page contains10real+2examples;12real
leave no example slots. With no real meals, six curated examples from the same
official owner may all appear. Later keyset pages contain real meals only and
retain the existing excluded-ID cursor contract. Visibility/ready/deleted/photo
eligibility is rechecked by the public projection, including an ID/projection race.

Four proposed photos were checked on their official Commons file pages on
2026-12-11. No new image download or app/model/production call was performed by
this source author. They are content choices, not published meals or nutrition:

| File | Credit stated by source | Licence | Source |
|---|---|---|---|
| Salmon with Rice and Sauce finished dish.jpg | Datariumrex | CC0 1.0 | [File page](https://commons.wikimedia.org/wiki/File:Salmon_with_Rice_and_Sauce_finished_dish.jpg) |
| Salmon meal.jpg | Zuxra.bmr | CC0 1.0 | [File page](https://commons.wikimedia.org/wiki/File:Salmon_meal.jpg) |
| Clam and shrimp spaghetti - November 2023 - Sarah Stierch 01.jpg | Sarah Stierch (source's explicit preferred credit; uploader Missvain) | CC BY 4.0 | [File page](https://commons.wikimedia.org/wiki/File:Clam_and_shrimp_spaghetti_-_November_2023_-_Sarah_Stierch_01.jpg) |
| Chicken Rice.jpg | MardianaAlias | CC BY-SA 4.0 | [File page](https://commons.wikimedia.org/wiki/File:Chicken_Rice.jpg) |

Licence URLs: [CC0](https://creativecommons.org/publicdomain/zero/1.0/),
[CC BY4.0](https://creativecommons.org/licenses/by/4.0/),
[CC BY-SA4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Commons authors/source/licences must be recorded **before** a single download.
Retain original bytes and source receipt, then use each photo once through the
ordinary app upload/analysis as the team account. Record the actual post/media
IDs and resulting app nutrition; never copy drawn503kcal/salmon/rice figures.
If app output is plainly wrong, correct only through the ordinary correction
path and retain what changed. Capture changes made to the photo (app resize/
format/crop) in the source receipt and preserve the applicable licence for any
adaptation. Do not relabel BY-SA as BY.

Root owns actual account/own-domain address/private password custody, approved
production analyses and credit-row setup. No RT account or external mailbox is
used. Missing account/content data is not a source coding hold. The initial
read-only receipt had0officialprofiles/0examplemeals/0photos; later approval
allows root to create real content and does not retroactively create that proof.

Existing test fixtures are not this content: plate1 is an empty public-domain
plate; plate2 is Acabashi lamb underCC BY-SA4.0; plate3 is Auckland Museum under
CC BY2.0. Their licence records do not make them a503kcal salmon meal.

## Current UI and suggestion composition

PM15:10/20thpass omits the undrawn photo badge entirely; the meal-page example
note and real photo credit/licence remain. No English fallback label is inserted
into Japanese. The shared-link person is checked against the server-only
official UID registry AFTER the existing consent/relationship reader; any
registered UID, including OFF, is omitted. Lookup failure refuses the suggestion
read. No browser registry permission or handle-string filter is used.

The visible list is a real attributed sharer, when eligible, PLUS up to5recent
other people. SQL overfetch is bounded6 to replace a duplicate sharer without
losing an available fifth other person. Both languages use source-read
today/yesterday/N-day reasons in the viewing device’s explicit calendar zone,
with a neutral hydration placeholder until that zone is known. Only actual
accepted relationships count: EN `Done · {n} followed`, JA
`完了 · {n}人をフォロー中`; zero uses plain Done/完了. The two-person frame7
has no bottom button. Pending requests remain Requested and are not counted.

Round17b’s anonymous-entry work is a separate branch/PR. This17c tree retains
the existing /first-meal route and verified account/credential recovery.
