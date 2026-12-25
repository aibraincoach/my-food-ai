# #1597 wait-expectations browser frames

Run on a disposable stack with production build optional:

```bash
export MFA_TEST_DISPOSABLE=1 ONLY_ENGINE=chromium WAIT1597_OUT=/tmp/wait1597-frames
node --test-concurrency=1 tests/browser/wait-expectations-1597.mjs
```

Repeat with `ONLY_ENGINE=webkit`. Output PNGs are named per scene (`processing-en`, `thumbs-ja`, etc.) at 390×844.

Live proof (PM Dec 25): seed with `tests/fixtures/wait-1597-live.mjs`, run `state/build/1597-d1-live-20261225/run-wait-1597-live-proof.sh` on a built disposable stack after owner-check and #2005/#2016.