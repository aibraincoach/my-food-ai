# My Food AI

Photograph a meal, write a caption, or say what changed, and see what was consumed. My Food AI keeps a private meal history with food outlines, estimated portions, calculated nutrition and every correction behind each result. It records what was eaten. It gives no advice, sets no targets and makes no health claims.

Live at https://noexcusesfoodapp.tech.

## Meta models

| Model | Job in the app | Where it is called | Where its use is recorded |
| --- | --- | --- | --- |
| SAM 3.1 (`sam-3.1`) | Outlines each food in a meal photo. | [sam.ts](src/lib/meta/sam.ts) | `model_calls.model` |
| Muse Spark 1.3 (`muse-spark-1.3`) | Names foods and portions, reads nutrition labels, interprets corrections, selects food references and estimates when references are unsuitable. | [spark.ts](src/lib/meta/spark.ts), [label.ts](src/lib/meta/label.ts), [match.ts](src/lib/fdc/match.ts), [approximate.ts](src/lib/fdc/approximate.ts) | `model_calls.model` |
| Muse Voice Transcribe 1.0 (`muse-voice-transcribe-1.0`) | Turns a spoken correction into text for the user to confirm. | [transcribe.ts](src/lib/meta/transcribe.ts) | `model_calls.model` |
| Muse Spark Open (default `meta-models/muse-spark-open-1026`), served by Baseten | An optional path for naming foods and portions. SAM and transcription stay on the Meta API. | [open-weights.ts](src/lib/meta/open-weights.ts) | `model_calls.model` and `model_calls.host`; post detail names the model that succeeded |

**Switch on Muse Spark Open:** sign in, open **Profile**, and turn on **Identify food with Muse Spark Open** under your handle. New meals use it, and post detail reads "Identified by Muse Spark Open". If it fails or returns an invalid result, the meal falls back to Muse Spark 1.3. [Setup and paired comparison](docs/open-weights.md).

To configure the open model on Baseten, supply the server-only `IDENTIFY_OPEN_API_KEY`, `IDENTIFY_OPEN_BASE_URL` and `IDENTIFY_OPEN_MODEL` values named in [.env.example](.env.example). Keep their values in private environment configuration. Built with Muse Spark Open under the [Muse Model License](https://huggingface.co/meta-models/Muse-Spark-Open-816B-A42B/blob/main/LICENSE.md).

USDA FoodData Central supplies nutrition references; Japanese food matching also uses [MEXT food composition data](src/lib/mext/meal-match.ts). These are databases, not models. Closest USDA references must pass food-kind, prepared-state, energy-density and main-component checks. A rejected reference gets another search; when no suitable reference remains, Muse Spark can supply a labelled estimate under the energy checks. A refused estimate stays unavailable with a reason. These checks reduce bad matches; they do not establish the accuracy of every meal. [Food matching](src/lib/fdc/match.ts), [closest records and estimates](src/lib/fdc/approximate.ts), [third-party notices](THIRD_PARTY.md).

Packaged foods that USDA FoodData Central does not hold are looked up in Open Food Facts. Contains data from [Open Food Facts](https://world.openfoodfacts.org), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

## For the judges

**Impact.** Food logging is abandoned because it is slow and its numbers are opaque. Here a photo is the whole entry, nutrition shows its reference or an estimate note, and a correction in plain words ("I ate half the rice") changes the record while keeping the earlier version. [Demo record](docs/demo.md).

**Use of Meta AI tooling.** SAM outlines photo foods, Muse Spark identifies them and interprets corrections, and Muse Voice Transcribe handles spoken corrections. Meta's open-weight Muse Spark Open is a real, switchable identification path. [Ten-photo evaluation and its limits](docs/eval.md), [real-model gates and their limits](docs/production-performance.md#pre-merge-gates-and-review), [open-weight comparison](docs/open-weights.md).

**Demo.** The intended journey is photo → outlined meal and source note → spoken or typed correction with retained history → Days and Search. A leftovers photo can record what was not eaten. [Demo record and its dated evidence](docs/demo.md); a fresh production walkthrough is being checked separately for the submission.

**Technical depth.** A durable job queue with leases and retries runs the pipeline. Every model call is traced. Item history is never overwritten: a correction supersedes rows instead of editing them ([migration 0007](supabase/migrations/0007_post_items_supersede.sql)). Accounts have hourly spending caps, and meal agents use revocable tokens. Feed reads and photo bytes are measured. [Worker timing](docs/production-performance.md), [worker drain under load](docs/load-test.md), [feed and photo measurements](docs/media-loading.md), [database egress](docs/egress.md), [sign-in protection](docs/auth-protection.md), [agent access](docs/agents.md).

## What was built

Capture by photo, caption, barcode and nutrition label; outlined food detail; editable item history and corrections; Saved meals and Log again; drinks with water and caffeine; Days and Search; a desktop layout; durable uploads; delete with Undo and Recently deleted; and revocable meal-agent access. Earlier plans and reports remain in [docs](docs/), including the dated [Run 8 report](docs/run8-final-report.md).

## Recent additions

- **Agents over MCP and API:** the [API guide](https://noexcusesfoodapp.tech/api), [MCP address](https://noexcusesfoodapp.tech/mcp) and [agent setup](docs/agents.md) use revocable account tokens.
- **Privacy:** the public [privacy page](https://noexcusesfoodapp.tech/privacy) explains data handling and administrator visibility.
- **Owner console:** [/admin](https://noexcusesfoodapp.tech/admin) opens only for the owner and authorized admins; anyone else gets Not found. Content reads are audited, and access changes are owner-only. [Console contract](docs/admin-console.md).
- **Calorie matching:** [guarded closest records and labelled estimates](src/lib/fdc/approximate.ts), including the main-component check, shipped in [#1686](https://github.com/aibraincoach/my-food-ai/pull/1686) and [#1700](https://github.com/aibraincoach/my-food-ai/pull/1700).
- **Japanese:** [English and Japanese locale selection](src/i18n/locales.ts), translated meal readers and [Japanese agent instructions](docs/agents.ja.md). The admin console has an explicit English-only design boundary.
- **Days and Search:** [Days](https://noexcusesfoodapp.tech/days) and [Search](https://noexcusesfoodapp.tech/search) require sign-in to find the account's meals.

## Tests

Completed disposable local runs on December 12, 2026 (UTC); these are dated results on the named heads, not a new run on every later commit:

| Command | Result | Source head | Completed |
| --- | --- | --- | --- |
| `npm test` (complete top-level suite) | 4,142 passed, 0 failed, 3 skipped | [`9cc25fbf`](https://github.com/aibraincoach/my-food-ai/commit/9cc25fbffa30a806a726402b12576ee2c7a98bc8) | December 12, 18:16 UTC |
| `npm run test:db` | 281 passed, 0 failed, 1 skipped | [`68e4e436`](https://github.com/aibraincoach/my-food-ai/commit/68e4e436c94d1e17f091d37eee585a4987c528a2) | December 12, 16:51 UTC |

The three full-suite skips cover servings/photo RPC, atomic drink-time edits and emergency pause/resume. Embedded Auth, queue-order and RLS live checks also disclosed missing seeded-user prerequisites; static checks are not live-session proof. [Disposable stack and test commands](docs/testing.md).

The local stack runs PostgreSQL, Auth, REST and app routes with scripted provider/Storage transports. It does not prove live provider availability or food accuracy. These counts come from the team's retained run logs; those private logs are not bundled in this README.

A passing test is not production acceptance. Phone-camera capture, installed-app sessions, mobile-data timing and background push are not established by these local runs.

## Run it

Copy `.env.example` to `.env.local` and fill in the server-only values it names, then run `npm install` and `npm run dev`. Apply `supabase/migrations` in number order. Never commit credentials.

## How this repository was built

Coding agents built it under written contracts, kept here: [planner contract](docs/planner-contract.md), [PM contract](docs/pm-contract.md), [review policy](REVIEW_POLICY.md), [backlog](BACKLOG.md).
