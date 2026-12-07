# #1601 modal focus: source candidate and pending proof

Plan: `/home/opc/.openrig/shared-docs/rigs/myfoodai/state/plan/backlog-2026-12-07/PLAN.md`, P1; planner row `qitem-20261207045750-8e3859f2e2d3b19d`.
Base: origin/main `79a07a20d6042735db9c55d2b9ede7959d4001ed`.
Branch: `fix/1601-modal-focus`; worktree: `/tmp/mfa-1601-modal-place`.

## Before facts (source inspection, not browser observations)

- Base `CaptureSheet.tsx:303–334` implemented a separate Tab/Escape listener, locked scrolling, and called `previousFocus.focus()` at cleanup. It did not inert the background or reject unavailable return targets. Its effect depended on `onClose` and `initialMode`.
- Base `Sheet.tsx:20–49` recorded `document.activeElement`, restored it without `preventScroll`, and inerts only confirmation/modal sheets. It maintained its own focus stack and trap.
- Base `PostMenu.tsx:19,43` closed the details menu before invoking the selected action, leaving the Delete row unavailable for focus restoration. `DeletePostSheet.tsx:18,33` did not supply an explicit return target.
- Camera desktop layout has outside scrim space (`globals.css:68`), but the camera roots did not handle a tap on that space.
- Plus-menu entry controls disappear when a camera entry opens; returning to the logical plus toggle must survive that transition and lazy loading.

## Candidate behavior

`modal.ts` owns focus containment, top-dialog arbitration, inert locks, and return selection. Components own open state and explicit return targets. Sheet and camera use the same helper; normal Sheet navigation-pill access is retained. Camera background is inert. Desktop outside taps use the same draft-preserving close function as its button and Escape. Return focus uses `preventScroll`, prefers the logical trigger, then the meal card (including a replaced card with the same ID), then the main heading. Nested scopes release their own locks only.

Menu dismissal focuses its visible summary before dispatching an action. Mobile plus and desktop new-post controls explicitly pass their logical opener; NavigationControls retains it through the loading sheet and camera mount. Delete confirmation supplies its captured opener/card to Sheet. Share source and share actions are unchanged; its modal focus handling now comes from the common helper.

## Verification actually performed

- `node --check` on the new modal test and DOM fixture, and the updated capture-entry test: passed.
- TypeScript isolated syntax transpilation of changed TS/TSX source: passed (syntax only; no type checking).
- `git diff --check`: passed.

Tests, typecheck, full suite, build, browser, services, external reviews and production checks **NOT RUN**. The parent reserved the heavy slot for sharing production proof and then #1550 B–D. This candidate is not a done verdict and has not been pushed or deployed.

Authored unit coverage: actual camera lifecycle/button/scrim handlers and Escape; Sheet close button/Cancel/scrim/Escape; actual delete cancellation state with no fetch; Tab/Shift+Tab, inertness, programmatic focus containment, nested and out-of-order release, idempotent cleanup, unavailable-trigger/card/heading fallback, replaced-card fallback, and explicit opener continuity across lazy capture loading. Camera coverage isolates the modal lifecycle effect from unrelated camera/upload/network effects; it does not simulate a physical camera or screen reader.

## Pending Chromium before/after proof

When the parent schedules a bounded browser job, record both the base and candidate using identical synthetic fixture and viewport. Preserve video plus a concise JSON assertion receipt. Record active element identity, connected/visible/enabled/inert state, background inertness, and scroll position at each step.

1. At a scrolled feed position, open camera from the mobile plus menu. Tab and Shift+Tab through every control plus one wrap; assert background inert. Close separately by camera close button and Escape; assert focus returns to `#post-menu-toggle` and scroll stays unchanged.
2. At desktop size, open camera from the sidebar new-post control. Close by a tap on the visible outside scrim; assert that exact opener receives focus without scrolling. Test both camera and composer roots; content taps must stay open. Mobile camera fills the viewport, so it has no visible outside scrim.
3. Open a meal menu and delete confirmation. Close separately by Cancel, Escape and outside tap; assert focus returns to that meal's summary, no DELETE request occurs, meal remains, and scroll stays unchanged.
4. Open a nested sheet from capture, dismiss it, and confirm focus/locks remain inside capture until capture closes. Exercise removed and disabled opener fallbacks with a synthetic DOM fixture; distinguish this from a real deletion/navigation proof.
5. Retain existing sharing assertions: modal Tab containment, inertness, close focus restoration and scroll behavior; EN/JA share-panel tests must still pass.

Run the focused tests (`modal-background`, `modal-focus`, `capture-entry-load`, `share-panel`) and the required full/type/build checks only in the parent's allocated slot. Per the latest owner instruction, any hours-long run remains skipped unless PM and owner both confirm necessity in writing.
