# Stale-state raise sites and outcomes

Each original function body is unchanged except the SQLSTATE. Lost ownership is terminal superseded work; other state changes are terminal visible failures.

| Function | Raised message | Outcome |
|---|---|---|
|`public.apply_post_remainder(uuid, uuid, uuid, uuid[], jsonb, text)`|Not-eaten job no longer owns this meal|worker finishes superseded job; newer meal is unchanged|
|`public.apply_post_remainder(uuid, uuid, uuid, uuid[], jsonb, text)`|Leftovers job photo changed|request returns conflict; worker records failure with no retry|
|`public.apply_post_remainder(uuid, uuid, uuid, uuid[], jsonb, text)`|Not-eaten photo changed|request returns conflict; worker records failure with no retry|
|`public.apply_post_remainder(uuid, uuid, uuid, uuid[], jsonb, text)`|Meal items changed during the not-eaten estimate|request returns conflict; worker records failure with no retry|
|`public.complete_empty_correction(uuid, uuid)`|Correction job no longer owns this meal|worker finishes superseded job; newer meal is unchanged|
|`public.correct_barcode_item(uuid, uuid, text, text, numeric, text, jsonb)`|Product changed|request returns conflict; worker records failure with no retry|
|`public.edit_post_item(uuid, uuid, text, uuid, text, numeric, jsonb)`|Item changed; reload before editing|request returns conflict; worker records failure with no retry|
|`public.fail_job(uuid, text, boolean)`|Job post changed|request returns conflict; worker records failure with no retry|
|`public.persist_correction(uuid, uuid, uuid[], uuid, jsonb, text)`|Correction job no longer owns this meal|worker finishes superseded job; newer meal is unchanged|
|`public.persist_correction(uuid, uuid, uuid[], uuid, jsonb, text)`|Correction progress changed during the model call|request returns conflict; worker records failure with no retry|
|`public.persist_correction(uuid, uuid, uuid[], uuid, jsonb, text)`|Correction message range is stale|request returns conflict; worker records failure with no retry|
|`public.persist_correction(uuid, uuid, uuid[], uuid, jsonb, text)`|Items changed during correction|request returns conflict; worker records failure with no retry|
|`public.persist_owned_analysis(uuid, uuid, jsonb, text, jsonb)`|Analysis job no longer owns this meal|worker finishes superseded job; newer meal is unchanged|
|`public.persist_photo_correction(uuid, uuid, uuid[], jsonb, text, jsonb)`|Photo job no longer owns meal|worker finishes superseded job; newer meal is unchanged|
|`public.persist_photo_correction(uuid, uuid, uuid[], jsonb, text, jsonb)`|Correction progress changed|request returns conflict; worker records failure with no retry|
|`public.persist_photo_correction(uuid, uuid, uuid[], jsonb, text, jsonb)`|Correction messages changed|request returns conflict; worker records failure with no retry|
|`public.persist_photo_correction(uuid, uuid, uuid[], jsonb, text, jsonb)`|Items changed during photo correction|request returns conflict; worker records failure with no retry|
|`public.persist_removed_rebuild(uuid, uuid, uuid[], uuid[], uuid[], jsonb, text)`|Rebuild no longer owns meal|worker finishes superseded job; newer meal is unchanged|
|`public.persist_removed_rebuild(uuid, uuid, uuid[], uuid[], uuid[], jsonb, text)`|Meal changed during rebuild|request returns conflict; worker records failure with no retry|
|`public.persist_removed_rebuild(uuid, uuid, uuid[], uuid[], uuid[], jsonb, text)`|Corrections changed during rebuild|request returns conflict; worker records failure with no retry|
|`public.persist_removed_rebuild(uuid, uuid, uuid[], uuid[], uuid[], jsonb, text)`|Photos changed during rebuild|request returns conflict; worker records failure with no retry|
|`public.requeue_rate_limited_job(uuid, timestamp with time zone, text)`|Job post changed|request returns conflict; worker records failure with no retry|
