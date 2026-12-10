# Print It — Frontend / Backend API Handoff (Contract v1.4)

The canonical contract is v1.4.0 and uses `/api/v1`. The runtime Swagger export lists implemented operations. The compatibility review records differences and pending routes. The notes below summarize the v1.4 and v1.3 contract revisions. [Canonical OpenAPI](openapi.yaml) · [Implemented Swagger](swagger.json) · [Frontend API compatibility review](../submission/API_COMPATIBILITY.md)

Version 1.3 introduced breaking changes relative to the earlier v1.2 contract.

## What changed in v1.4?

Favorites are implemented for verified CUSTOMER and ADMIN sessions. `GET /favorites?page=1&limit=20` returns the session owner's active products as `{data, pagination}`. The total is an integer count across all pages. Inactive saved products reappear when reactivated.

Use `PUT /favorites/products/{productId}` to save an active product and `DELETE /favorites/products/{productId}` to clear it. Send the product UUID in the path with the session cookie and CSRF header. Omit the query string and body. Both return `204` with an empty body on success. Fetch a fresh CSRF token after login. PUT returns `404` for inactive or missing products. DELETE is idempotent and can remove an inactive product. [Implemented Swagger](swagger.json)

## Admin analytics overview

Send `GET /api/v1/admin/analytics/overview?from=2026-12-01&to=2026-12-10` with a verified ADMIN session cookie. The GET requires no CSRF header. Both dates are inclusive `YYYY-MM-DD` dates in `Asia/Damascus`, with up to 366 calendar days. Optional `groupBy` defaults to `day` and also accepts `month`. Optional `lowStockThreshold` defaults to `5` and accepts a nonnegative safe integer written in decimal digits. Supply each parameter once.

The `200` body contains `range`, `currency` (`SYP`), `generatedAt`, `overview`, `orders`, `payments`, `sales`, `costs`, `customRequests`, `timeSeries`, `topProducts`, and `inventory`. Counts are integers and money is returned as two-decimal strings. `overview.requestsAwaitingReview` includes all current `SUBMITTED` and `UNDER_REVIEW` requests. Render `payments.averagePaidOrderValue` and `costs.estimatedGrossProfit` as unavailable when null.

Use the zero-filled `timeSeries` in its returned order. Each bucket carries `successfulMockAttempts` and `successfulMockPaymentAmount` based on successful attempt creation time. The amount is `"0.00"` when the bucket has no successful attempts. Monthly buckets use the first day of the month as their `date` and include only records in the requested range.

Every response uses `Cache-Control: private, no-store`. Invalid queries return `400 VALIDATION_ERROR` with `error.details.fields`. An absent or expired session returns `401`, and an unverified session or a session without the ADMIN role returns `403`. [Analytics fields and definitions](ADMIN_ANALYTICS.md) · [Implemented Swagger](swagger.json)

## Persistent in-app notifications

All paths below use the existing `/api/v1` prefix. Send the same verified session cookie used for orders. For both PATCH requests, send the session-bound `X-CSRF-Token` obtained after login and use an empty body. All four successful responses return `200` with `Cache-Control: private, no-store`.

| Operation | Response |
| --- | --- |
| `GET /notifications?page=1&limit=20` | `{ "data": [notification], "pagination": { "page": 1, "limit": 20, "total": 1 } }` |
| `GET /notifications/unread-count` | `{ "count": 1 }` |
| `PATCH /notifications/{id}/read` | The updated notification object. Repeated calls preserve its original `readAt`. |
| `PATCH /notifications/read-all` | `{ "updatedCount": 1 }`. Repeating when the inbox has no unread rows returns `{ "updatedCount": 0 }`. |

```json
{
  "id": "94b7f068-4405-46f9-af65-6c5c9b0d6b7f",
  "orderId": "ec9ecd25-7045-46ef-ac02-77d767c128dc",
  "type": "ORDER_STATUS_CHANGED",
  "title": "طلبك جاهز للتسليم",
  "message": "أصبح طلبك جاهزاً للتسليم.",
  "readAt": null,
  "createdAt": "2026-12-06T12:30:00.000Z"
}
```

After marking the example notification read, `readAt` becomes an ISO timestamp such as `"2026-12-06T12:31:00.000Z"`. Page defaults to 1 and accepts 1 through 1,000,000. Limit defaults to 20 and accepts 1 through 100. Supply one integer per parameter. The list sorts by `createdAt DESC, id DESC` and `total` counts all notifications in the requested scope. Out-of-range result pages within the validated bounds return an empty `data` array. Poll the unread count every 30–60 seconds.

The verified session identifies the recipient for each query and update. Sending another user's notification ID returns the same `404 NOT_FOUND` as an absent ID, including for Admin sessions. Anonymous reads return `401`. For writes, the global CSRF guard may return `403 CSRF_TOKEN_INVALID` before authentication. Validation errors use the existing `{ "error": { "code", "message", "details" } }` envelope.

The default scope serves the existing Arabic fulfillment notifications for `IN_PROGRESS`, `READY_FOR_DELIVERY`, `SHIPPED`, and `DELIVERED`. Append `?scope=all` to **each** inbox operation to list, count, or mark expanded notifications as read. Expanded responses include nullable `orderId`, `customRequestId`, `quoteId`, and `paymentAttemptId`. Every quote event includes `customRequestId` for frontend quote navigation. Use `quoteId` when calling the quote API. Payment notifications link to the order and identify its attempt. Keep the same scope when refreshing unread counts or marking an item read.

The expanded inbox records request review and resubmission, quote issuance, decision and expiry, order creation and cancellation, payment outcomes, and fulfillment. Quote acceptance and order creation share a single notification, as do successful payment and confirmation. Workflow email is a separate local channel for information requests, rejections, quote issuance, and shipments. [Runtime Swagger](swagger.json) · [Notification architecture](../architecture/notifications.md)

## Custom request review and chat

- Admins can send `{"status":"UNDER_REVIEW"}` to `PATCH /admin/custom-requests/{id}` from `SUBMITTED` or `NEEDS_INFO`. Entering review clears the old review note. Resuming from `NEEDS_INFO` starts a new review cycle and adds an inbox notification. Customers can still resubmit from `NEEDS_INFO`. If resubmission wins the race, the admin PATCH starts review of the edited request.
- Use `GET` and `POST /custom-requests/{id}/messages` as the owning customer. Verified admins use `GET` and `POST /admin/custom-requests/{id}/messages`. Reading works for every status. Rejected requests accept no new messages.
- GET accepts `page` (1–1,000,000, default 1) and `limit` (1–100, default 20). It returns `{data, pagination: {page, limit, total}}`, newest first by `createdAt DESC, id DESC`.
- POST requires the session cookie, a fresh session-bound `X-CSRF-Token`, and JSON with `clientMessageId` (UUID) and `text` (1–2000 characters after trimming). Both new messages and identical retries return `201` with `id`, `customRequestId`, `senderId`, `senderRole`, `clientMessageId`, `text`, and `createdAt`. Keep the same UUID and text for a retry. Conflicting reuse returns `409 CLIENT_MESSAGE_ID_CONFLICT`. A new message on a rejected request returns `409 INVALID_STATE`.
- The optional Socket.IO connection uses the API origin, `/socket.io`, the default namespace, and `withCredentials: true`. Refetch the inbox on `notifications.changed` and the relevant conversation on `chat.changed` with `{customRequestId}`. Refresh on reconnect and keep REST polling available. [Realtime setup and behavior](../architecture/realtime.md)

## What changed in v1.3?

- Money fields use PostgreSQL `NUMERIC(12,2)` and **JSON decimal strings** (e.g. `"150.00"`, denominated in `SYP`), replacing integer `*Minor` amounts. Backend computes/validates all prices; never trust price amounts sent by the browser.
- Product variants are `IN_STOCK` or `MADE_TO_ORDER`; product pictures are shared across its variants. `GET /products` can return `startingPrice`. Cart state remains in the browser, not a backend table or endpoint.
- Custom requests start at `SUBMITTED` with text, optional measurements and 1–5 attached photos (JPEG/PNG/WebP; up to 10 MiB per photo). No draft or device-specific fields. States: `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFO`, `REJECTED`, `QUOTED`.
- Each Custom Request may have **one Quote** (7-day default validity); its `unitPrice` includes design and manufacture. Quote `total` equals `unitPrice × quantity` and excludes shipping; `estimatedCost` is internal to admins.
- Show the fixed shipping fee and final total from `GET /quotes/{id}/shipping-preview` before the customer confirms a quote. Send the preview's `shippingFee` as `expectedShippingFee` on acceptance. On `409 SHIPPING_PRICE_CHANGED`, refresh the preview and ask for confirmation again. The server adds the fee once when creating the order. `Order.total = subtotal + shippingFee`.
- Shipping address is a single `shippingAddress` object for both Catalog checkout and Custom Quote acceptance. **Required:** `recipientName`, `phone`, `city`, `details`. **Optional:** `latitude` and `longitude`, which must be supplied **together** or **both omitted**. The client must NOT send the previous address keys `fullName`, `region`, `street`, `postalCode` or `deliveryNotes` (nor `district`). Map coordinates do not change the fixed shipping fee. The backend validates the address DTO before storing it as a JSONB snapshot on the Order.
- The target Custom Reorder flow creates a **new request** with optional `sourceRequestId` based on a previous `DELIVERED` or `CANCELLED` Custom Order. The customer may revise the quantity and needs a new quote. Custom Reorder remains pending.
- An Order Item references **exactly one** of a catalog variant or a custom quote, and its own snapshot quantity and unit price. The target allows one review per Order Item after delivery. Review APIs remain pending.
- Mock payment can be retried after failure. Successful payment and conditional IN_STOCK deduction must be atomic, using idempotency and a single successful attempt per Order.

## Authentication: contract vs implementation

The implemented Auth routes use server-side sessions. The default `sid` cookie is `HttpOnly` with `SameSite=Strict`, with `Secure` enabled in production. Fetch a session-bound CSRF token before writes and refresh it after login. [Frontend full-flow guide](FRONTEND_FULL_FLOW_AR.md) · [Backend setup](../../README.md#local-setup)

For same-site requests across origins, send `credentials: 'include'` and configure CORS for the frontend origin. A truly cross-site frontend deployment requires a separate decision on cookie settings, CORS, and HTTPS.

### Account management and recovery

`PATCH /auth/me` returns the existing bare User. `POST /auth/change-password` requires the current password and a verified session. `POST /auth/forgot-password` accepts an email with anonymous CSRF and returns a generic `202`. `POST /auth/reset-password` accepts the reset code and new password and leaves authentication to the login flow. Both password writes revoke all sessions for that account.

Registration and profile changes accept 7–20 character phone strings with ASCII digits and an optional leading plus. Send only the fields edited so older stored phone values can remain in use during unrelated edits. [Frontend account handoff](FRONTEND_ACCOUNT_RECOVERY.md)

## Implementation / review boundaries

- The v1.4 logical diagrams and historical v1.3 files are linked in the [architecture index](../architecture/README.md).
- The Favorites table is created by TypeORM migration `1795824004000`. The PostgreSQL E2E suite applies that migration to an empty database. [Testing](../submission/TESTING.md)
- Monetary representation, application validation, status transitions, ownership checks, concurrency and idempotency need service-layer tests. Static document checks are not runtime tests.
- Configure the approved demo shipping fee as documented in the project README. Confirm final cookie/CSRF behavior and upload storage before declaring implementation-ready.
