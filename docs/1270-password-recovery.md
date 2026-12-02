# #1270: password changes require a recent reset-link session

The new-password page and server action share `recoverySession`. They accept only a verified JWT with a `recovery` AMR entry from the last 15 minutes. A normal password session, generic OTP, missing/malformed timestamp, timestamp more than 60 seconds ahead, or stale recovery cannot access the form or invoke the password write. Up to 60 seconds of future Auth/app clock skew is allowed; the past-side 15-minute window is unchanged. Both paths reuse the existing invalid-reset banner and request-link path. No new words or keys.

The app obtains verified claims with `getClaims()` after `getUser()`. The action repeats the gate independently of the page, so hiding the form is not the security boundary. A claims-read error currently uses the existing invalid-reset message, including a transient failure; a getUser failure in the action uses the existing password-save failure. Neither failure writes a password.

## Auth server boundary

This PR does not change production Auth settings. `MFA_STACK_SECURE_PW=1` enables secure password-change reauthentication only on the disposable test stack. Production activation requires the PM's separate order after merge.

The pinned GoTrue v2.197.0 implementation checks session creation time: beyond 24 hours, password updates require a reauthentication nonce. A fresh normal session can still call the Auth API directly. The app gate cannot prevent that direct call; this remaining gap is deliberate and disclosed. `current_password` is supported by a separate Auth setting; it does not substitute for a nonce under the selected reauthentication policy. No new change-password screen is built.

The hosted project’s Auth version and recovery AMR have not been observed. Local PKCE proof does not establish hosted compatibility. The planner/PM must decide the hosted verification and rollback conditions before release; no production probe is authorized here. Reverting this app PR restores the earlier app gate without changing Auth settings.

Sources: [UserUpdate](https://github.com/supabase/auth/blob/v2.197.0/internal/api/user.go#L138), [security configuration](https://github.com/supabase/auth/blob/v2.197.0/internal/conf/configuration.go#L824).

## Proof and scope

Local GoTrue with secure password change enabled allowed a fresh password session, refused a session aged 25 hours without a nonce, and still refused when only `current_password` was supplied. All accounts, clones and containers were removed.

A generated recovery token verified through the implicit POST endpoint has AMR `otp`. The app's real emailed PKCE flow has AMR `recovery`; a real local Mailpit/GoTrue exchange proved this distinction. The gate deliberately does not broaden to OTP. See [GoTrue verify flow](https://github.com/supabase/auth/blob/v2.197.0/internal/api/verify.go#L174).

Four action/page refusal assertions failed on main, then passed after the shared gate. Replaying the exact main action source with a real local Auth client also changed a password from an ordinary verified password session; old-password login then failed and new-password login succeeded. That replay uses translation/redirect/client-factory harness boundaries, not a built main app route. Six focused tests cover the refusal, fresh action and timestamp/claim boundary cases. The existing 16 reset/session regressions, TypeScript, message checks and full-source lint pass. The optimized local Next build passes.

Chromium at 390×844 passed the real Next app flow: request reset mail, follow the local inbox link, exchange PKCE in the actual callback, show the form and change the password. The old password then fails and the new one signs in. Normal-session and stale-recovery page/direct-action attempts fail without any Auth password PUT; the original password remains usable. The stale AMR was aged only in the owned local database and a real refresh issued a signed token. Both refusal contexts first authenticate through the actual profile route, excluding a missing-session false positive.

WebKit at 390×844 passed the same three cases, recorded across two runs: the first two completed before a resource stop, and only the stale-recovery case was resumed. Completed cases were not repeated. No physical phone or production mail delivery was tested. Mailpit catches all test mail; credentials/accounts are synthetic. The initial app fixture mixed 127.0.0.1 and localhost; Next normalizes loopback hosts, which split cookies across the redirect. Using localhost consistently for the app fixed that fixture without changing product code. Keep that convention in manual browser runs.

Manual harness: `tests/browser/password-recovery-flow.mjs`, with an owned disposable Next app/Auth/REST/Mailpit stack, APP_URL on localhost, API_URL on loopback, ONLY_ENGINE and MFA_BROWSER_OUT. Local services are real; account setup, local inbox lookup and session aging are fixture controls. It is outside the default test glob. Evidence and cleanup receipts live in the shared OpenRig state at backlog14/1270/STEP0.md.
