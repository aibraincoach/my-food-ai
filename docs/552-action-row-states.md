# Action-row state proof (#552)

The local fixture uses the real PostActions, ThumbsFeedback, SavedMealListeners,
feedback/bookmark state logic, global pointer hook and current theme CSS at
390×844. It bundles these components with esbuild; routes, navigation, deferred
sheets and first-run hints are scripted boundaries. This proves the component
states, not a complete authenticated application or a physical phone.

The original Round 7 section 7a specifies 44px targets around unchanged 24px
icons; pointer-down opacity .55 even while saving; immediate selection with
extra taps dropped; visible failure and rollback; unavailable processing thumbs.
Existing accepted deviations are the faint token #B4AFA7 instead of #C9C5BD,
and the 2px overlap between adjacent targets (later control wins).

The frame's 52px row number disagrees with the historical source. The parent
of Fleet18, a6dda6e5230640b3e5b91227f2195a745f7497f5, and merge
1eb0b8551db0c3cf6b86254d04599381b6bdf465 use identical row geometry:
44px controls with -10px vertical margins contribute 24px, plus 10px top and
4px feed / 6px detail bottom padding. The normal row is therefore 38px feed
and 40px detail; errors/hints can add content. All 11 later first-parent
PostActions revisions through base 72232d91 preserve its row classes. The
prior b81fd7bf target expansion deliberately offsets the extra target size
with margins. No later shrink was found. The planner accepted this as a frame
discrepancy on Dec 2; D1/D2 go to the PM in the verdict. No product height edit.

Run from the repository with dependencies and a locally installed Playwright:

```sh
MFA_TEST_DISPOSABLE=1 ONLY_ENGINE=chromium ACTION_STATE_OUT=/absolute/external/output \
MFA_PLAYWRIGHT_MODULE=/absolute/playwright/index.mjs \
TEST_CHROMIUM_EXECUTABLE=/absolute/chrome-headless-shell \
nice -n 19 node tests/browser/action-row-states.mjs
```

ONLY_ENGINE also accepts webkit. ACTION_BUILD_ONLY=1 compiles without opening a
browser; ACTION_SKIP_BUILD=1 uses the existing output. Supply these only for the
same source revision. The WebKit runtime can run inside a locally available
Playwright container with no network, mounting the compiled output, driver and
browser cache. The fixture serves on loopback port64552. Keep one heavy job,
core0 affinity and the team's load/memory gate; an external wrapper enforces a
180-second cap and cleans the owned container. The script itself checks the
start gate (load below1.2, free4.25GiB, nice19).

Each engine writes state screenshots and a JSON receipt. It holds pointer-down
before sampling and checks the real global pressed marker. Native link dragging
is suppressed so moving the mouse away to cancel a click does not strand the
WebKit pointer in a drag session; link destinations are recorded instead of
navigating away. Feedback and save POSTs are held, then fail with500; counts,
selection, rollback and visible copy are asserted. Separate processing and
ready-with-no-comment fixtures check unavailable thumbs. A detail fixture checks
its unchanged40px height.

No database records, votes or saved meals are created; browser/server shutdown
and owned-container removal are the cleanup. Production visual proof, physical
phones, full-app navigation/sheets, and the full #1283–#1287/#1320 authenticated
regression matrix are not established by this isolated test.
