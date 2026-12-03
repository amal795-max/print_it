# Print It — Frontend / Backend API Handoff (Contract v1.4, REVIEW)

**Source of truth:** `docs/api/openapi.yaml` (contract `1.4.0`). The HTTP base path stays `/api/v1`.

> Contract revision for team review; not a claim that routes are implemented or tested. v1.3 is **breaking** relative to the merged v1.2 contract. Agree the change with the frontend and backend before treating it as the adopted contract. In particular, verify Auth with its backend owner.

## What changed in v1.4?

Favorites are implemented for verified CUSTOMER and ADMIN sessions. `GET /favorites?page=1&limit=20` returns the session owner's active products as `{data, pagination}`. The total is an integer count across all pages. Inactive saved products reappear when reactivated.

Use `PUT /favorites/products/{productId}` to save an active product and `DELETE /favorites/products/{productId}` to clear it. Send the product UUID in the path with the session cookie and CSRF header. Omit the query string and body. Both return `204` with an empty body on success. Fetch a fresh CSRF token after login. PUT returns `404` for inactive or missing products. DELETE is idempotent and can remove an inactive product. [Implemented Swagger](swagger.json)

## What changed in v1.3?

Read `docs/api/FRONTEND_CHANGELOG_v1_3_AR.md` for the full field-level comparison. Summary:

- Money fields use PostgreSQL `NUMERIC(12,2)` and **JSON decimal strings** (e.g. `"150.00"`, denominated in `SYP`), replacing integer `*Minor` amounts. Backend computes/validates all prices; never trust price amounts sent by the browser.
- Product variants are `IN_STOCK` or `MADE_TO_ORDER`; product pictures are shared across its variants. `GET /products` can return `startingPrice`. Cart state remains in the browser, not a backend table or endpoint.
- Custom requests start at `SUBMITTED` with text, optional measurements and 1–5 attached photos (JPEG/PNG/WebP; up to 10 MiB per photo). No draft or device-specific fields. States: `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFO`, `REJECTED`, `QUOTED`.
- Each Custom Request may have **one Quote** (7-day default validity); its `unitPrice` includes design and manufacture. Quote `total` equals `unitPrice × quantity` and excludes shipping; `estimatedCost` is internal to admins.
- Show the fixed shipping fee and final total from `GET /quotes/{id}/shipping-preview` before the customer confirms a quote. Send the preview's `shippingFee` as `expectedShippingFee` on acceptance. On `409 SHIPPING_PRICE_CHANGED`, refresh the preview and ask for confirmation again. The server adds the fee once when creating the order. `Order.total = subtotal + shippingFee`.
- Shipping address is a single `shippingAddress` object for both Catalog checkout and Custom Quote acceptance. **Required:** `recipientName`, `phone`, `city`, `details`. **Optional:** `latitude` and `longitude`, which must be supplied **together** or **both omitted**. The client must NOT send the previous address keys `fullName`, `region`, `street`, `postalCode` or `deliveryNotes` (nor `district`). Map coordinates do not change the fixed shipping fee. The backend validates the address DTO before storing it as a JSONB snapshot on the Order.
- Custom Reorder is a **new request** with optional `sourceRequestId` based on a previous Custom Order that is `DELIVERED` or `CANCELLED`. The customer may review/modify the quantity; a new quote is required. Old request, quote and order stay unchanged.
- An Order Item references **exactly one** of a catalog variant or a custom quote, and its own snapshot quantity and unit price. One review per Order Item after delivery. No order status history endpoint/table.
- Mock payment can be retried after failure. Successful payment and conditional IN_STOCK deduction must be atomic, using idempotency and a single successful attempt per Order.

## Authentication: contract vs implementation

The implemented Auth routes use server-side sessions. The same-site MVP uses an `HttpOnly` session cookie with `SameSite=Strict` and enables `Secure` in production. See the [frontend Auth handoff](FRONTEND_AUTH_HANDOFF_AR.md) for the cookie name, configuration, and CSRF flow.

For same-site requests across origins, send `credentials: 'include'` and configure CORS for the frontend origin. A truly cross-site frontend deployment requires a separate decision on cookie settings, CORS, and HTTPS.

## Implementation / review boundaries

- The v1.4 logical diagrams and historical v1.3 files are linked in the [architecture index](../architecture/README.md).
- The Favorites table is created by TypeORM migration `1795824004000`. The PostgreSQL E2E suite applies that migration to an empty database. [Testing](../submission/TESTING.md)
- Monetary representation, application validation, status transitions, ownership checks, concurrency and idempotency need service-layer tests. Static document checks are not runtime tests.
- Configure the approved demo shipping fee as documented in the project README. Confirm final cookie/CSRF behavior and upload storage before declaring implementation-ready.

## Suggested review checklist

1. Backend: confirm table names/constraints and which DTOs/controllers will implement v1.4.
2. Auth owner: confirm actual endpoints, `Set-Cookie`, OTP, CSRF and CORS; update OpenAPI if different.
3. Frontend: acknowledge breaking changes, especially string money, custom quote totals, Order shipping and Reorder.
4. After approval: merge the docs PR. Keep `/api/v1` path unchanged. Implement and test DB migrations/API in code PRs, separately from docs approval.
