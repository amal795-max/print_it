# Account profile and password recovery

All paths below are relative to `/api/v1`. Send JSON and use `credentials: 'include'` on browser requests. Call `GET /auth/csrf-token` before any write and send the returned token in `X-CSRF-Token` with its session cookie. Use an anonymous session for recovery. After login rotates the cookie, fetch a fresh token for authenticated writes.

## Endpoints

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /auth/me` | Verified session | `200` with the existing bare public User |
| `PATCH /auth/me` | Verified session and CSRF. Send `fullName`, `phone`, or both. | `200` with the same bare User shape and the same session and CSRF token |
| `POST /auth/change-password` | Verified session and CSRF. Send `currentPassword` and `newPassword`. | `200` with `{"message":"Password changed successfully"}` |
| `POST /auth/forgot-password` | CSRF and `{"email":"customer@example.com"}` | `202` with `{"message":"If the account is eligible, a password reset code will be sent."}` |
| `POST /auth/reset-password` | CSRF. Send `email`, six-digit string `otp`, and `newPassword`. | `200` with `{"message":"Password reset successfully"}` |

The bare public User contains `id`, `fullName`, `email`, `phone`, `role`, `isVerified`, and `createdAt`. These responses and their errors use `Cache-Control: no-store`.

- Send only changed profile fields. `fullName` is 2–150 characters and must contain a non-whitespace character. New phone values on both registration and profile edits must match `^\+?[0-9]+$` and be 7–20 characters including the optional leading `+`. Local numbers such as `0912345678` and international numbers such as `+963912345678` are valid. Keep phone numbers as strings. The stored value controls uniqueness. Omit the phone when editing only the name, including when the existing phone uses legacy formatting. Historical shipping details stay as captured on the order.
- New passwords must be 8–128 characters, use at most 72 UTF-8 bytes, and contain uppercase, lowercase, a number, and a special character. Keep confirmation in the form and omit it from API requests. Keep the reset code as a string to preserve leading zeros.
- Clear account and CSRF state after a successful password change or reset and direct the user to login. All preexisting sessions for that account lose access. The API clears the current cookie on change and also on reset when that cookie belongs to the reset account. An anonymous recovery session remains anonymous. Other browsers may retain an obsolete cookie until they sign in again.
- Use the same forgot endpoint for resend. Start the 60-second resend timer after `202`. An eligible account may receive a reset email whose code is valid for 10 minutes from issuance. `202` is a generic acknowledgment for eligible, unverified, and unknown addresses and is independent of the mail provider result. Prompt the user to check their inbox and offer resend when the timer elapses.

## Errors and retries

Read `error.code`, `error.message`, and `error.details` from the standard error envelope. The UI can map codes to localized messages.

| Status and code | Frontend behavior |
| --- | --- |
| `400 VALIDATION_ERROR` | Show field errors when provided. Each request accepts only the fields listed above. |
| `400 CURRENT_PASSWORD_INCORRECT` | Prompt for the current password again. |
| `400 PASSWORD_UNCHANGED` | Ask the user to choose a different password. |
| `400 INVALID_OR_EXPIRED_OTP` | Show a generic code error. This covers incorrect, expired, exhausted, used, and ineligible codes. |
| `401 UNAUTHORIZED` | Clear stale account state and prompt for login. |
| `403 CSRF_TOKEN_INVALID` | Bootstrap CSRF for the current cookie and retry with the new token. |
| `409 PHONE_ALREADY_IN_USE` | Ask for another phone. |
| `429 RATE_LIMIT_EXCEEDED` | Stop automatic retries. Use `Retry-After` when present or back off for the account window. |

PostgreSQL applies per-route limits across backend instances. Each IP can make 10 change, 10 forgot, or 30 reset requests per one-minute window. Each account can make 10 change, 5 forgot, or 10 reset requests per 15-minute window. Recovery buckets use the normalized email and apply to unknown addresses too. Each reset challenge permits up to five incorrect guesses. A resend issues a new challenge after the cooldown and shares the existing account attempt budget. A successful password write also preserves the remaining resend cooldown.

## Local Swagger walkthrough

Apply the account migration to a disposable local PostgreSQL database, start the backend on Node.js 22, and open [Swagger UI](http://localhost:3003/api/docs). Use a test inbox through a local SMTP catcher for a manual recovery walkthrough. Automated tests inject a mail double.

1. Execute `GET /auth/csrf-token`. Paste the token into **Authorize → CsrfToken**. Swagger uses the browser's matching cookie.
2. Sign in as a verified fixture account. Fetch and authorize a fresh CSRF token. Compare `GET /auth/me` with the response from `PATCH /auth/me`.
3. Change the password. Confirm the current browser and a second logged-in browser receive `401` from `GET /auth/me`. Bootstrap a new token and sign in with the new password.
4. In an anonymous browser profile, bootstrap CSRF, submit forgot, retrieve the code from the test inbox, and submit reset. Confirm the old password fails, the new password works, and the reset itself leaves the browser anonymous.

## Deployment and configuration

Use migration `1795824007000-AddAccountRecovery.ts`. It adds a credential version and the reset challenge and rate-limit tables. The version is checked against PostgreSQL by authenticated routes and draft media access. Sessions issued before this migration's backend release lack a version and require one fresh login. Revoked session records can expire normally in Redis or memory.

`PASSWORD_RESET_SECRET` is optional. Set it to 64 hex characters generated from 32 random bytes, for example with `openssl rand -hex 32`. All backend instances must share the value. When unset, the server derives a recovery key from the existing strong `SESSION_SECRET`. Keep both server-side. Rotating the selected key invalidates outstanding reset codes and starts new recovery rate-limit buckets. Existing `SESSION_STORE=redis` and `SESSION_STORE=memory` configurations are supported. The account flows run independently of the optional BullMQ worker and Prometheus/Grafana.

For a future Render release, publish a new version of the existing Apps Script deployment first so its production `/exec` endpoint accepts both OTP subjects. An operator can then apply the additive PostgreSQL migration on the approved target and roll out the backend to all instances. Finish switching traffic off older backend revisions before enabling the frontend flow. Valid server settings are `MAIL_PROVIDER=smtp` (default, with the existing SMTP settings) and `MAIL_PROVIDER=apps_script` (with `MAIL_APPS_SCRIPT_URL` and `MAIL_APPS_SCRIPT_SECRET`). Verify registration and recovery with separate controlled accounts after the rollout. Keep the additive migration in place during an application rollback. The prior backend cannot enforce credential-version revocation, so invalidate all existing cookies and stored sessions when rolling back to that revision, for example by rotating `SESSION_SECRET` before exposing the older backend to traffic. [Apps Script publishing guide](../../integrations/apps-script/README.md)
