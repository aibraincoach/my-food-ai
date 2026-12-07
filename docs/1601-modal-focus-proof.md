# #1601 modal focus: source candidate and pending proof

Plan: `/home/opc/.openrig/shared-docs/rigs/myfoodai/state/plan/backlog-2026-12-07/PLAN.md`, P1; planner row `qitem-20261207045750-8e3859f2e2d3b19d`.
Current base: main `fea49c2cf4e4b87a7b0cb18ae73738a390bfefa3`; original source observations below refer to `79a07a20d6042735db9c55d2b9ede7959d4001ed`. The three modal commits rebased without aggregate patch changes.
Branch: `fix/1601-modal-focus`; worktree: `/tmp/mfa-1601-modal-place`.

## Before facts (source inspection, not browser observations)

- Base `CaptureSheet.tsx:303–334` implemented a separate Tab/Escape listener, locked scrolling, and called `previousFocus.focus()` at cleanup. It did not inert the background or reject unavailable return targets. Its effect depended on `onClose` and `initialMode`.
- Base `Sheet.tsx:20–49` recorded `document.activeElement`, restored it without `preventScroll`, and inerts only confirmation/modal sheets. It maintained its own focus stack and trap.
- Base `PostMenu.tsx:19,43` closed the details menu before invoking the selected action, leaving the Delete row unavailable for focus restoration. `DeletePostSheet.tsx:18,33` did not supply an explicit return target.
- Camera desktop layout has outside scrim space (`globals.css:68`), but the camera roots did not handle a tap on that space.
- Plus-menu entry controls disappear when a camera entry opens; returning to the logical plus toggle must survive that transition and lazy loading.

## Candidate behavior

`modal.ts` owns focus containment, top-dialog arbitration, inert locks, and return selection. Components own open state and explicit return targets. Sheet and camera use the same helper; normal Sheet navigation-pill access is retained. Camera background is inert. Desktop outside taps use the same draft-preserving close function as its button and Escape. Pointerdown, pointerup and click must all target the backdrop root; selecting text inside then releasing on the root cannot close the draft. A callback ref updates the same focus scope on root replacements, retaining nesting order and acquiring new inert locks before releasing the old path. Body scroll locks before the null-root guard and always returns cleanup. Return focus uses `preventScroll`, prefers the logical trigger, then the meal card (including a replaced card with the same ID), then the main heading. Nested scopes release their own locks only.

Menu dismissal focuses its visible summary before dispatching an action. Mobile plus and desktop new-post controls explicitly pass their logical opener; NavigationControls retains it through the loading sheet and camera mount. Delete confirmation supplies its captured opener/card to Sheet. Sharing now runs through the modified shared modal helper, so the change DOES affect its execution path. Intended sharing behavior stays the same: background inertness, contained Tab/Shift+Tab, Escape/close handling and restoration to its Share meal trigger. The intentional focus changes are preventScroll and available-trigger/card/heading fallback. Existing sharing tests must pass unchanged; the source refactor alone does not prove behavior unchanged.

The base Sheet.tsx:27–45 already intercepted Tab and programmatic focus across its panel plus navigation pill for nonmodal sheets. This candidate preserves that path and leaves their background active; it does not add modal inertness or restrict focus to the panel alone. A dedicated regression retains pill traversal. A page-wide untrapped path would change the base behavior and is not introduced here.

Planner 05:31 ruling: outside-tap acceptance applies only where a backdrop is visible. The fullscreen phone camera has no visible outside target, so that route is N/A on the phone. Its existing explicit Close/Back controls and Escape remain acceptance routes; the composer delegates its explicit Close/Back control to closeDraft. Delete Cancel stays an explicit route. Desktop camera/composer outside dismissal remains required. Before/after screenshots documenting phone fullscreen and desktop backdrop remain owed and must be included in the PR packet.

## Verification actually performed

- `node --check` on the new modal test and DOM fixture, and the updated capture-entry test: passed.
- TypeScript isolated syntax transpilation of changed TS/TSX source: passed (syntax only; no type checking).
- `git diff --check`: passed.

Historical source-only state: the initial candidate had not run tests or typecheck. Current focused evidence is recorded below; full suite/build/browser and final-head external review remain owed. This is not a done verdict.

Authored unit coverage: actual camera lifecycle/button/composer-close/scrim handlers and Escape; pointerdown-inside/text-selection ending on the backdrop; null-root scroll lock; composer/photo/text/barcode/label root replacements preserving Tab and inertness; Sheet close button/Cancel/scrim/Escape; actual delete cancellation state with no fetch; Tab/Shift+Tab, inertness, programmatic focus containment, nested and out-of-order release, idempotent cleanup, unavailable-trigger/card/heading fallback, replaced-card fallback, and explicit opener continuity across lazy capture loading. Camera coverage isolates the modal lifecycle effect from unrelated camera/upload/network effects; it does not simulate a physical camera or screen reader.

## Pending Chromium before/after proof

When the parent schedules a bounded browser job, record both the base and candidate using identical synthetic fixture and viewport. Preserve video plus a concise JSON assertion receipt. Record active element identity, connected/visible/enabled/inert state, background inertness, and scroll position at each step.

1. At a scrolled feed position, open camera from the mobile plus menu. Tab and Shift+Tab through every control plus one wrap; assert background inert. Close separately by camera close button and Escape; assert focus returns to `#post-menu-toggle` and scroll stays unchanged.
2. At desktop size, open camera from the sidebar new-post control. Close by a tap on the visible outside scrim; assert that exact opener receives focus without scrolling. Test both camera and composer roots; content taps and a textarea text-selection drag ending on the backdrop must stay open. Replace the dialog root through composer, photo/text, barcode and label states, and check Tab/Shift+Tab containment after each transition. Mobile camera fills the viewport, so its outside-tap case is N/A under planner05:31; capture a fullscreen screenshot and exercise its visible Close/Back control.
3. Open a meal menu and delete confirmation. Close separately by Cancel, Escape and outside tap; assert focus returns to that meal's summary, no DELETE request occurs, meal remains, and scroll stays unchanged.
4. Open a nested sheet from capture, dismiss it, and confirm focus/locks remain inside capture until capture closes. Exercise removed and disabled opener fallbacks with a synthetic DOM fixture; distinguish this from a real deletion/navigation proof.
5. Run existing share-panel tests unchanged and retain existing sharing assertions: modal Tab containment, inertness, close focus restoration and scroll behavior; EN/JA share-panel tests must still pass.

Run the focused tests (`modal-background`, `modal-focus`, `capture-entry-load`, `share-panel`) and the required full/type/build checks only in the parent's allocated slot. Per the latest owner instruction, any hours-long run remains skipped unless PM and owner both confirm necessity in writing.

### Follow-up: backdrop-to-content drag release

Before this source fix, a primary pointer down on the backdrop followed by release inside content could produce a common-ancestor backdrop click and dismiss the draft. The shared backdrop helper now requires pointer down, pointer up AND click on the backdrop. Pointer cancellation and each click reset the gesture. Existing component spreads receive the pointer-up handler; modal focus, nested scopes, inert reference counts and scroll locks are unchanged.

Authored DOM contracts cover both textarea-to-backdrop and backdrop-to-textarea drags with common-ancestor clicks, preserved inertness/draft focus, then a normal outside tap closing and returning focus to the actual trigger with preventScroll. Cancellation, missing pointer-up, content click and stale click reuse also refuse dismissal. Existing camera scrim contracts now include pointer-up. These cases were initially authored without execution; current focused execution is recorded below. Actual before/after Chromium EN/JA and WebKit preview checks, desktop visible-backdrop cases, fullscreen-mobile outside n/a, and existing unchanged sharing tests remain owed. This source commit does not claim #1601 complete.

## Current focused execution (December 7)

At source head `73d55cc0cfa0574ff3166a0d8f9d8eecfe911909`, all four selected files (`modal-background`, `modal-focus`, `capture-entry-load`, unchanged `share-panel`) passed: 66 tests, 66 pass, zero fail/cancel/skip/todo. Raw log and SHA-bound receipt are `state/build/1601-modal-place-20261207/{focused-current-1.log,FOCUSED-CURRENT-1.json}`. This is synthetic DOM/VM behavior proof, not browser or physical-camera proof. No app server, migration, production fixture or model analysis was started.

Route type generation passed. The first TypeScript attempt hit the imposed 384 MiB heap limit (exit -6); that failed log is retained, and only the failed compiler phase was retried with a 2048 MiB heap and one V8 worker. The retried compiler exited0 with an empty diagnostic log, recorded in `TYPES-CURRENT-2.json`; route type generation0 from the first attempt is retained. No focused tests were repeated for this documentation update.

## Build finding and render-safe opener state

The43af local production-build attempt stopped in prebuild ESLint with four react-hooks/refs errors; no successful build is claimed for that head. Delete and navigation now hold their rendered return targets in React state, captured by their event handlers, rather than reading ref.current into JSX. Capture creates a pure backdrop gesture once; its actual click event asks that gesture whether dismissal is valid, then calls the latest guarded closeDraft. No callback that can read refs is passed to a factory during render. Existing callback consumers of backdropDismiss remain compatible. The camera DOM test now evaluates the actual component backdrop binding instead of replacing it with a callback fixture.

Targeted ESLint passed with zero diagnostics after this correction. All four modal/capture/share focused files passed66/66 again after the helper/component change, with zero fail/cancel/skip/todo. The intermediate useMemo attempt still triggered the refs rule and is preserved in the external failed lint log, not promoted to pass. New-head types/build/external review and browser proof remain separate requirements.
