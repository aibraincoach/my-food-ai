# Local food-resolution deadlines (#1520)

Built on PR1519 head183864a11fc24b49630080d2a2b6951c8be00382. The local resolution deadline was thrown as MetaApiError in match, closest-food and estimate, so the worker stored the model-refusal category. These deadline sites now share one ioError503 factory with the existing fdc prefix and existing database-busy copy. No strings, retries or job fencing change.

Four actual public-function triggers through drainOnce failed before the fix and pass after it, checking the local stored reason, retry flag and existing EN/JA category. Offline, one worker,192MiB,nice19/core0/shared lock; no real network, database, measurements or production. A first test-harness syntax error was corrected before recording the four behavior failures.
