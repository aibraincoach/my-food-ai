# Nutrient identity and locale guard tests

Run the focused checks from the checkout root, with the project resource gate and one test worker:

```sh
node --import ./scripts/lib/server-only.mjs --import tsx --test --test-concurrency=1 tests/nutrient-id-parity.test.mjs tests/i18n-locale-formats.test.mjs tests/card-language-english.test.mjs
```

`scripts/lib/server-only.mjs` is the named Node test loader for Next's `server-only` marker. It is a test-process preload, never an import into the Next build, application runtime, or browser bundle. `npm test` already uses the project test harness; the command above is for hand-run tests.

The parity check compares USDA numeric identities with the private `nutrientMessages` ID map, currently 32 IDs. Display translations remain separate from matching and canonical English identity. Removing an ID from either map must fail. It does not compare translated label text with USDA names.

The syntax guard rejects missing/undefined formatter locales, fixed English presentation locales, locale object/JSX properties, and locale bindings/defaults/destructuring, including `as const` wrappers. It is a syntax check, not a data-flow/type analysis: aliases and dynamically calculated locales still require review. Comments alone never exempt code. Each allowed occurrence is printed with its file, line, syntax and reason. Changing an allowed timezone probe into a rendered date fails.

The explicit contracts are:

- `src/i18n/format.ts`: the central formatter boundary takes the caller's locale.
- `src/lib/posts/days.ts`, `src/lib/search/dates.ts`, `src/lib/posts/capture-zone.ts`: fixed English is used only for calendar parts or timezone validation, never a rendered date string.
- The enumerated device-timezone readers in `scripts/check-locale-formats.mjs`: only the exact `Intl.DateTimeFormat().resolvedOptions().timeZone` expression is allowed. A timezone identifier is not viewer-formatted text.
- `src/i18n/machine-messages.ts`: existing English API machine-message contract.
- Worker `remainder.ts` / `recompute.ts`, agent `ops.ts`, pipeline `wording.ts`: existing stored English reply/wording contracts pending the reader switch.
- Pipeline `results-card.tsx`, `render-zone.ts`, `read-card-data.ts`, and `posts/items.ts`: existing stored English card-data/PNG contracts. `results-card.tsx` passes `locale="en"` to `ResultsCard` with English translators; `ResultsCard` itself has a required locale and no English default. `cardTranslator('en')` / `nutritionTranslator('en')` here are writer inputs. There is currently no `nutrientsTranslator('en')` call in application source; canonical USDA names remain a separate English identity map. A future canonical-writer use requires its own justified entry, rather than a blanket exemption for that helper.

Japanese water and meal-drink tests spy on the locale argument as well as checking numbers. EN and JA grouping can be identical, so matching strings alone would let fixed-English formatting pass.

## Existing bounded browser walk

`tests/browser/nutrition-i18n.mjs` is documented here for separately authorized disposable checks; it was **not run** for this tests-only change. It is a reading/wording walk, not a timing benchmark, physical-phone proof, or Realtime correctness test. Its Realtime helper acknowledges subscriptions without delivering data events. English parity contexts block service workers; JA uses normal application behavior.

Prerequisites: two already-built loopback app servers on the same disposable synthetic stack (base and head), installed Playwright browsers, and an owned fixture output directory outside the checkout. It must contain `session.json` (array of `{name,value}` synthetic account cookies) and `fixture-ledger.json`. The ledger must identify `post`, `failed`, `unavailable`, `date`, `labelChanges` (`{id,value,before,after}` rows), and `dataExceptions` (explicit stored data strings). The stack also needs the Japanese synthetic meal/item/reply, clarification/no-food records and Saved meal used by the runner. `capture-acceptance.mjs setup` and `reading-acceptance.mjs extend` create the core reading fixture; they do not supply the full nutrition fixture/label exceptions by themselves. Do not point these commands at an owner account or infer missing fixture values.

With that fixture already prepared, the exact bounded single-state commands are:

```sh
export MFA_TEST_DISPOSABLE=1
export APP_URL=http://127.0.0.1:3100
export I18N_BASE_URL=http://127.0.0.1:3101
export CAPTURE_CHECK_OUT=/tmp/nutrition-i18n-proof
export ONLY_STATE=nutrition
export NODE_OPTIONS='--max-old-space-size=192 --v8-pool-size=1'
# Optional when Playwright is installed outside the checkout:
# export MFA_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs
# Optional system Chromium; otherwise Playwright chooses its installed browser:
# export TEST_CHROMIUM_EXECUTABLE=/usr/bin/chromium
ONLY_ENGINE=chromium timeout --signal=TERM --kill-after=5s 90s nice -n 19 taskset -c 0 node tests/browser/nutrition-i18n.mjs
ONLY_ENGINE=webkit timeout --signal=TERM --kill-after=5s 90s nice -n 19 taskset -c 0 node tests/browser/nutrition-i18n.mjs
```

Run one engine at a time under the existing shared resource lock/gate; these commands do not bypass it. `ONLY_STATE` accepts comma-separated names declared in the runner. `READING_PREFLIGHT=1` selects only the feed/open check; `READING_EN_ONLY=1` selects base+head EN; `READING_JA_ONLY=1` selects head JA. Do not combine mode flags. `READING_RESUME=1` reuses existing engine receipts/snapshots and skips completed cases; inspect them first. A timeout is an incomplete check, never a pass or permission to repeat completed cases.

Receipts are `<engine>-nutrition-reading.json` and `<engine>-nutrition-snapshots.json` (preflight has a `-preflight` suffix), JA PNGs, and failure PNG/HTML on an exception. Inspect `pass`, the exact build/locale/state cases, errors and overflow records. Fixture ownership, server shutdown, resource monitoring and cleanup belong to the owning disposable-stack harness; the browser runner only closes its own browser/contexts. Browser version and fixture provenance must accompany any future result.
