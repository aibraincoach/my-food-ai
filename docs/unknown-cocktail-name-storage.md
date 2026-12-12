# Unknown cocktail name storage and portion audit

New unknown-cocktail items store the user's caption as the name, unchanged.
The existing `unavailable:unknown_cocktail:<name>` reason is the app-name
identity. The current reader already formats that identity with
`nutrition.appUnknownCocktail`; legacy English-suffix rows keep that same reason
and therefore retain their existing localized rendering. No name-literal
inference, schema change, backfill, new string or production write is added.

The current consumers ItemRows, ItemEditSheet, desktop SearchBox and OutlineOverlay use
`displayItemName`; cardDataFromRow stores appName and localizeCardData formats
it for live cards and stored-card rendering. Tests cover plain new names and
legacy suffix names in EN/JA, including unchanged typed-literal controls.

## Existing portion text

The writer keeps protocol values `amount not specified`, `top up, amount not
specified` and the mint-specific unknown portion. These do not become new copy:

- ItemRows renders numeric ml or a measured mass; missing mass is its existing
  dash. ItemEditSheet's heading/input also use mass/dash, not these raw strings.
- Card data preserves portionText only for a numeric ml value when mass is
  missing. ResultsCard consumes that filtered field. SavedNutritionThumbnail
  uses the same card formatter.
- SearchBox formats a numeric beverage volume or its existing
  search.volumeUnavailable/search.portionUnavailable strings.
- Share titles use the user's nonempty cocktail caption, then fall back to food
  names; they do not include portion text. A new unknown cocktail comes from a
  nonempty caption, so its title retains the user's text. The private-link OG
  image route returns a photo image and does not render item/portion text.
- Shared-pot paragraphs can show raw portion text, but unknown cocktails and
  unspecified recipe ingredients are not shared-pot rows. Structured API or
  worker context may retain these protocol values; those are not reader copy.

No audited ordinary cocktail display surface needs a new portion label here.
If another consumer exposes raw protocol text, report that path to the PM rather
than inventing a translation or rewriting personal text.

Verification is source tracing and focused formatter/pipeline tests, not a new
browser/OG screenshot or a production-data observation. Full suite/test:db and
final-head review remain separate checks before merge.

The desktop SearchBox residual now also uses displayItemName on the feed-projected
appName descriptor. An actual-component JSX consumer test covers new and legacy
rows in EN/JA beside an identical typed-literal control. This is not a browser
screenshot or a new inferred identity rule.
