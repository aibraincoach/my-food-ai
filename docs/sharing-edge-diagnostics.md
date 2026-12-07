# Sharing Edge availability and privacy-safe diagnostics

Candidate base: `79a07a20d6042735db9c55d2b9ede7959d4001ed`.
Planner: `qitem-20261207062338-c596edcba0246d3c`, amended 06:25Z: **environment markers only**. An incoming `x-vercel-id` is never platform evidence. This supersedes the original diagnostics-only/no-trust-change assignment.

## Behavior

On `VERCEL==='1'` or a nonempty VERCEL_ENV environment value, select the first usable validated address from x-vercel-forwarded-for, x-real-ip, then first x-forwarded-for hop. Preserve the current <=45-character/dot-or-colon/hex-digit validation. Invalid candidates are skipped. With no usable address, HMAC the fixed `unknown` bucket and emit lookup_keys/no_ip once per Request.

Without those environment markers, ignore **all** address headers and x-vercel-id. Preserve the loopback fixed127.0.0.1 bucket; other hosts use unknown. No trusted-header fallback is enabled by an incoming platform-looking header.

This intentionally trades per-address limiter precision for availability when the address is unavailable: missing/invalid-address requests share the same failure counter. A valid22-character random capability still resolves via its SHA256 and the service-only RPC; no audience, link-enabled, deletion or SQL authorization rule changes. The bucket does not grant access to any meal. The root cause of the production503 is **not proven**, and this candidate does not claim it fixes a confirmed Vercel header behavior.

Missing/short middleware service secret remains503 and reports key/not_configured. An early no-client configuration check ensures a missing key is labeled before admin construction. The actual address hash also checks/report its real source; crypto failure is never replaced by an unkeyed hash or public fallback. Existing HKDF/AES/HMAC derivation and owner encryption/recopy format are unchanged.

## Exact logging contract

One console.error argument: `{share_read:<fixed enum>, error:<fixed enum>}`. No source Error object/name/message/cause/stack is passed; no IP, header, path, secret, hash, ciphertext or meal DTO field is logged.

- no address: lookup_keys/no_ip, once per Request (including a successful request);
- key missing/short: key/not_configured;
- key derivation/signing failure: key/KeyDerivationError or key/AddressHashError;
- unexpected lookup hashing failure: lookup_keys/LookupKeyError;
- read catch phase: admin_client/AdminClientError, secret_digest/SecretDigestError, lookup_keys/LookupKeyError, rpc/RpcError or dto_validation/InvalidDto.

A shared helper runtime-validates both enums, so even a forged SDK Error.name or invalid JavaScript caller cannot escape into logs. A fresh private reported-error sentinel suppresses duplicate failure logs through nested key→lookup→read catches, without suppressing future requests. A no_ip notice and a later unrelated failure can each emit one line: they are different facts. Logging failures cannot alter the public response. Legitimate404/429 from the RPC and invalid capability404 do not produce failure diagnostics; an unknown-address request may still have its no_ip notice.

Public503 body and LINK_HEADERS remain unchanged. No environment value is printed. No production access/debug endpoint is added.

## Authored tests and fixture coverage

`tests/share-edge-diagnostics.test.mjs` uses the real middleware capability branch, real readLinkMeal/capability/link-crypto/admin/cancellation/fetch helpers, real installed Supabase SDK, and real Node/Edge-runtime crypto with mocked fetch. Synthetic keys only. No Auth or owner reader is permitted on the capability branch. Shared fixture `tests/fixtures/share-edge-graph.mjs` also supports baseline main (missing diagnostic module is allowed only in the fixture), so no-forwarded-header + x-real-ip and no-address cases can fail on main's actual503 behavior rather than an import failure.

Authored cases cover trusted/present/absent/fallback/invalid IP headers, VERCEL_ENV-only deployment marker, off-Vercel spoofed x-vercel-id/all IP headers ignored, local loopback unchanged, fixed unknown-bucket hash, one no_ip line per Request, stage failures, short/missing key, legitimate404/429, fixed-body/headers and exact safe log fields with injected private error/header/DTO/ciphertext strings. All tests are unrun.

Searched root tests/fixtures for VM compilation/loading of link-read/capability/link-crypto/admin/middleware. The two existing strict fixtures which compile changed crypto/capability source (`share-link-crypto`, `share-owner-route`) now map the real common diagnostics module. Existing middleware fixtures stub capability/read or directly import real modules; admin-cancellation compiles unchanged admin/fetch source and needs no new dependency. No assertions removed or diagnostic behavior stubbed in the new Edge graph.

Suggested focused selection for root: share-edge-diagnostics, share-link-crypto, share-owner-route, share-link-title, share-owner-status, share-targets, share-panel, admin-cancellation, cancellation, brand-site. The reviewer/root selects required full-suite and deployment checks; no focused/full/runtime test has run in this subtask.

## Validation and deployment limits

Only syntax-only TypeScript transpilation, MJS syntax checks and diff whitespace checks performed. No typecheck, test execution, build, service, browser, model, network, deployment, push or PR mutation. No proven503 root cause or issue-done verdict.

Source review, planner-approved diagnostic access/deployment, focused then full checks under the shared slot, completed final-head Perplexity and one separately ordered production pass4 remain owed. Root owns production coordination; this branch makes no production request or change.


### Framework/crypto fixture realm correction

The first root-run RED controls exposed a fixture brand mismatch: real Node NextResponse.next requires its forwarded headers to be an instance of Node Headers, while the middleware VM had been constructing Edge Headers. The fixture now allows per-module global overrides and gives **only middleware** Node Headers, matching the imported real Node NextRequest/NextResponse. The real framework response path is retained; no response stub or trusted-positive control was removed. Lookup, real SDK wrapper, HKDF/crypto and cancellation modules still receive Edge globals. This hybrid fixture tests that graph; it is not proof of a fully Edge-bundled Next framework or a Vercel deployment. Product source is unchanged by this follow-up. No tests executed for the correction; root will repeat the same RED controls and focused checks.
