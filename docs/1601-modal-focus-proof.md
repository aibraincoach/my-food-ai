# Modal focus behavior

The shared modal helper owns top-dialog arbitration, background inert locks, Tab containment and focus restoration. Components own whether a sheet is open. Capture handles Escape after descendants so an inner control can prevent dismissal; composition events never dismiss. Ordinary sheets retain their existing capture-phase Escape behavior. Both paths keep top-scope arbitration.

Capture uses its guarded draft-preserving close callback for Back, Close, Escape and a complete desktop backdrop gesture. An inside-to-outside drag, cancelled gesture or incomplete gesture does not dismiss. Fullscreen phone capture has no outside backdrop target. Posting blocks closure.

Return focus prefers the available logical trigger without scrolling, then the current meal card, then a heading. A menu returns to its summary. Nested scopes retain outer locks; replacing a camera/composer root transfers the same scope and locks. Sharing uses the same helper and retains its existing dismissal and focus behavior.

The modal, capture-entry and sharing tests exercise the actual helper and component handlers with a synthetic DOM. They do not establish physical-camera or real-browser behavior. Run the repository build and normal suite on the final candidate; current execution receipts belong in the PR result rather than this behavior reference.
