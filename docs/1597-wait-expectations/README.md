# #1597 wait-expectations browser frames

Run on a disposable stack with production build optional:

```bash
export MFA_TEST_DISPOSABLE=1 ONLY_ENGINE=chromium WAIT1597_OUT=/tmp/wait1597-frames
node --test-concurrency=1 tests/browser/wait-expectations-1597.mjs
```

Repeat with `ONLY_ENGINE=webkit`. Output PNGs are named per scene (`processing-en`, `thumbs-ja`, etc.) at 390×844.

Full Round 102 / 109 coverage still needs authenticated Home, Profile, meal page, and admin Reports strip on the built app; extend this runner or add `scripts/browser/wait-expectations-1597-live.mjs` when the isolated stack is up.