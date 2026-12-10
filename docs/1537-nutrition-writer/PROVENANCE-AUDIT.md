# Reviewed source provenance delta for0122

Audited against the prior `tests/fixtures/source-writers.json` inventory before
refreshing it. Exactly three source assignments and one SQL file are added;
no existing assignment/SQL provenance entry is removed or changed.

| Site | Authority and emitted existing form |
| --- | --- |
| `resolved-saved-copy.ts`: `unavailableRef(matched.unavailable)` | Existing current selection resolver's unavailable reason and existing unavailable formatter. Same `unavailable:<code>:<detail>` family already rendered. Saved nutrient/certificate values do not issue this reason. |
| `resolved-saved-copy.ts`: `ref` | Current fresh selection plus canonical full-detail identity, or current selected joined MEXT record. Emits the existing positive USDA integer or `mext:NNNNN` family. Saved source_ref is not used as authority. |
| `trusted-saved-record.ts`: `n.sourceRef` | Existing canonical `scaleNutrition`/`scaleMextNutrition` output and current unavailable scaling. Carries their existing source families; does not construct a new source prefix. |
| `0122_shared_nutrition_writer.sql` |28 source_ref lines; SHA256 of the trimmed source-ref lines `25b5ea1bb7c62e47d3723bcdb584046d6e43a344066bad210d1978ef4d9aba07`. Existing16 caller expressions forward their source_ref unchanged; the typed helper stores its explicit source parameter. Atomic ordinary copies preserve SQL snapshot values, and resolved drinks receive service-selected/scaled facts. |

The existing actual NutritionTable EN/JA render corpus is retained byte for byte
through its JSON prefix. It has22 forms, including historical read-only forms;
no new form is introduced. Canonical JSON forms SHA256:
`66256068e0e0e67148ddf318048d7f316e6ee483fec700cb6f0b33c54878a83f`.
The inventory refresh records only these audited existing-family additions.

The item-record guard now independently retains the16 original caller inventory
and exact reviewed rewrite bodies, accounts for retirement of the old saved
writer via the new atomic publisher, and checks16 current helper delegations.
It requires one private typed INSERT with all14 column/value positions, rejects
future direct writers even if they supply both fields, and preserves field-loss
and0087 historical-body mutation coverage. Actual native acceptance is tracked
separately from these source/render guards.
