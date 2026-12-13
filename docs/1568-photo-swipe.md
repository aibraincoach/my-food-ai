# Photo swipes in meal details (#1568)

Current main has no `PhotoModal` component or separate expanded-photo modal.
`Carousel` opens the meal through `DoubleTap`; `PostDetail` renders the enlarged
photo in `OutlineOverlay`. This change adds horizontal pointer tracking to that
existing viewer. It adds no new controls or modal. Desktop photo arrows and
Left/Right handling remain in `OutlineOverlay`; the enclosing post dialog keeps
its existing native `dialog.showModal()` focus handling and `onCancel` Escape
handling. It does not currently use #1605's `openModalFocus` helper; that
contract discrepancy remains for the parent/planner to assess.

The photo and its outlines follow one horizontal finger. Releasing beyond
18% of the frame (bounded to 40–80px) advances one slide; shorter drags reset.
The first/last photo ignore outward movement. Native `pan-y pinch-zoom` retains
vertical scrolling and browser pinch behavior. A second pointer or native
pointer cancellation resets the swipe without navigating; already zoomed views
retain native panning. Drawing and item editing keep their existing handlers.

Focused checks: `node --import tsx --test --test-concurrency=1 tests/photo-swipe.test.mjs`.
The browser test is `tests/browser/photo-swipe.mjs`; run with `APP_URL` on
127.0.0.1, `MFA_TEST_DISPOSABLE=1`, `PHOTO_SWIPE_POST_ID` for an owned test meal
with exactly three photos, `TEST_SESSION_FILE` containing that test account's
Playwright cookies, `MFA_PLAYWRIGHT_MODULE`, and optionally
`TEST_CHROMIUM_EXECUTABLE` / `PHOTO_SWIPE_OUT`. It checks finger tracking,
forward/back, both ends, a short drag, and a vertical gesture. Preparing this
change does not establish browser or physical phone acceptance.

The Firefox check in `tests/browser/photo-swipe-firefox.mjs` uses the same
disposable meal and session at `APP_URL`. Set `PHOTO_SWIPE_BIDI` to the
loopback WebDriver BiDi endpoint for the dedicated test Firefox on the RDP
display. It checks touch swipes in the phone detail and expanded desktop
view, native vertical scrolling on the phone layout, and drawing a box
in both views. `PHOTO_SWIPE_OUT` writes the result and
`PHOTO_SWIPE_SCREENSHOT` saves the last view on failure.

#1210 real-phone check to retain: On a three-photo meal, swipe left twice and
right twice in the enlarged photo view; confirm the photo tracks the finger,
first/last outward swipes stay put, vertical scrolling and pinch zoom/pan still
work, and closing returns focus correctly. Record phone, browser/installed-app
mode, release, and result. This remains unproved until exercised on a phone.
