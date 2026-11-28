# Print It — Frontend API Handoff (Auth)

> **Status:** Auth is implemented on `master`. Repository HTTP tests use an in-memory session store and stubbed database and mail services.
>
> **Implemented API reference:** runtime Swagger at `/api/docs` (`swagger.yaml`).
>
> **Target contract for planned features:** `docs/api/openapi.yaml` (v1.3). An endpoint described there may not yet be implemented.

## 1. Session Cookie & CORS

- Authentication uses server-side cookie sessions. Redis is the default store, with `SESSION_STORE=memory` available for local development.
- Default cookie name: `sid` (configurable with `SESSION_NAME`). Attributes: `HttpOnly`, `SameSite=Strict`, `Path=/`; `Secure` is enabled in production. The default session lifetime is 24 hours.
- `GET /api/v1/auth/csrf-token` bootstraps a session; successful login **rotates the session cookie**. Cookies are transported via `Set-Cookie` response headers and automatically attached by the browser when permitted. Do not read or set the session ID manually from frontend JavaScript.
- CORS allows one configured `FRONTEND_URL` (default `http://localhost:3001`), with `credentials: true`. Use `credentials: 'include'` in `fetch` requests. Keep local hostnames consistent (`localhost` vs `127.0.0.1`).
- For cross-site frontend/backend deployments, coordinate HTTPS, allowed origins and cookie policy before integration. `SameSite=Strict` is for the current same-site setup; changing to `Lax` alone would not enable cross-site credentialed fetch.

## 2. CSRF integration

1. `GET /api/v1/auth/csrf-token` with `credentials: 'include'` returns **200** `{ "csrfToken": "..." }` and initializes/reuses the session.
2. Store that token in the frontend API client, and send `X-CSRF-Token: <token>` along with `credentials: 'include'` on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`). **Do not include it in JSON request bodies.**
3. Invalid/missing token: **403**, `error.code = "CSRF_TOKEN_INVALID"`; requests are rejected before Nest controller business logic.
4. After successful login **fetch a fresh token**, because login rotates the session. Discard it after logout.
5. The CSRF guard exempts `GET`, `HEAD`, `OPTIONS`, and `TRACE`. This exemption does not create routes for those methods.

```js
const base = 'http://localhost:3002/api/v1';
const res = await fetch(`${base}/auth/csrf-token`, { credentials: 'include' });
const { csrfToken } = await res.json();
// Attach X-CSRF-Token to subsequent write requests using the same browser session.
```

## 3. Error response shapes and codes

Validation errors use **HTTP 400** and `error.code = "VALIDATION_ERROR"`:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": {
      "fields": [
        { "field": "email", "code": "INVALID_FORMAT", "message": "..." }
      ]
    }
  }
}
```

The exact message/field code varies. **Do not assume `error.details.fields` exists on every non-validation error.** Auth uses codes including `CSRF_TOKEN_INVALID`, `RATE_LIMIT_EXCEEDED`, `EMAIL_NOT_VERIFIED`, `EMAIL_ALREADY_VERIFIED`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `SERVICE_UNAVAILABLE`, and `INTERNAL_SERVER_ERROR`. There is no complete cross-feature error-code enum yet; `requestId` is not implemented. HTTP **429** uses `RATE_LIMIT_EXCEEDED` and retains `Retry-After` when supplied.

## 4. Attachment API — multipart `removeAttachmentIds`

For the **planned** attachment APIs, submit repeated multipart keys with the exact name `removeAttachmentIds` (no brackets or JSON string):

```js
formData.append('removeAttachmentIds', firstId);
formData.append('removeAttachmentIds', secondId);
```

This is a **target contract**, not a currently implemented endpoint.

## 5. Image upload limits

Per image: **10,485,760 bytes (10 MiB)**; JPEG, PNG, WebP. The target custom-request contract allows **1–5 images**. Client-side validation can be added now; server enforcement belongs to the upcoming upload implementation.

## 6. `city` vs `deliveryCity`

The v1.3 shipping address uses `shippingAddress.city` for the applicable order/quote-acceptance flow. An older custom-request `deliveryCity` field was removed from the v1.3 contract. No closed supported-city list or separate matching requirement is currently defined. Coordinate UI field naming before implementing checkout/quote acceptance.

## 7. Currently implemented Auth endpoints

Base path: `/api/v1/auth`.

| Method | Path | Success response |
| --- | --- | --- |
| `GET` | `/csrf-token` | `200 {csrfToken}` |
| `POST` | `/register` | `201 {user}` |
| `POST` | `/verify-otp` | `200 {message}` |
| `POST` | `/resend-otp` | `200 {message}` (generic acknowledgment) |
| `POST` | `/login` | `200 {user}` + rotated session cookie |
| `GET` | `/me` | `200` public user; unauthenticated `401` |
| `POST` | `/logout` | `204` empty body |

Resend OTP uses per-IP throttling (3 requests/minute) and a 60-second cooldown after a code is activated. The generic acknowledgment is also returned when delivery fails. The only implemented API outside the Auth routes above is `GET /api/v1/admin/users`, which requires an admin session. Catalog, Custom Requests, Quotes, Orders, Payments, and Reviews endpoints in the canonical OpenAPI are planned.

## 8. Verified development account

The repository provides no seeded shared test account. Register a local development user, read the OTP in the inbox for the configured SMTP transport, call Verify OTP, then Login. Mailpit works if configured separately as the local SMTP transport. Swagger's illustrative password `LocalDemoPass123!` is an **example only**.

## Planned decisions / coordination

- **Favorites:** Product favorites are outside the current canonical contract and have no implemented endpoints or database table.
- **Custom quote → checkout:** current target flow is **Accept Quote → Order directly**; cart is initially intended for ready-made catalog products. UI/UX alignment remains pending.
- Frontend team: please share your actual local and deployment **frontend Origin** for CORS/cookie verification.
