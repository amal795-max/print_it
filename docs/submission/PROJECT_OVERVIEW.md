# Project overview

## Purpose

Print It is the backend for an MVP that lets customers request 3D-printed replacement parts, exchange review information with an administrator, receive a quote, confirm shipping pricing, create a custom order, and exercise a mock payment flow for demonstration. Administrators manage categories, Products, Variants, and Product Images.

## Technology

- NestJS 12, TypeScript 6, Node.js, and Express
- TypeORM with PostgreSQL; schema synchronization is disabled
- `express-session`, Redis by default through `connect-redis`, and an explicit development-only memory-store option
- Email OTP delivery through Nest Mailer/Nodemailer and configurable SMTP
- Vitest, Nest testing utilities, and Supertest
- OpenAPI 3.0.3 with Nest Swagger serving a curated YAML contract
- Sharp for uploaded image validation; Helmet, CORS, validation pipes, throttling, and session-bound CSRF protection

## Implemented features

- Registration always creates an unverified `CUSTOMER`; passwords and OTPs are bcrypt-hashed.
- OTP verification is atomic and single-use. Resend has a generic response, cooldown/concurrency protection, and delivery-failure safety.
- Login requires a verified account, regenerates the session, and requires a fresh CSRF token afterward.
- Public category reads and verified-admin category create/update/delete operations.
- Verified-admin Product listing, detail, draft creation, and publication. The admin API also manages Variants and Product Images. Catalog images of published Products are public, and draft image retrieval requires a verified administrator session.
- Verified-customer custom requests with one to five validated JPEG/PNG/WebP photos, private local attachment storage, pagination, ownership isolation, and resubmission after `NEEDS_INFO`.
- Verified-admin review transitions and one quote per eligible custom request.
- Customer-only quote reads, fixed-fee shipping preview, accept/decline decision, and atomic custom-order creation.
- Customer-only order and mock-payment-attempt reads with ownership filtering.
- Demo-only idempotent payment attempts. A successful attempt atomically confirms an eligible order and deducts in-stock catalog inventory when relevant; it does not contact a payment provider.

## Target API coverage

Verified customers and administrators can manage their own Favorites. Public Product listing and detail, reviews, catalog checkout, and admin order operations remain target work. Admin Product list pagination and Category paths and response shapes differ from the canonical contract. [API compatibility](API_COMPATIBILITY.md)

## Architecture

The service is a modular monolith. Nest modules share one PostgreSQL database and one HTTP process. Authentication and Users remain separate modules. Cross-cutting HTTP configuration applies CORS, API versioning, structured validation, a global exception filter, throttling, and CSRF. Route guards then enforce verified sessions and roles; services enforce ownership and state transitions.

See [SYSTEM_ARCHITECTURE.svg](SYSTEM_ARCHITECTURE.svg) for component boundaries and [ROLE_PERMISSION_DESIGN.svg](ROLE_PERMISSION_DESIGN.svg) for authorization.

## Environment setup

1. Install Node.js 22+ and run `npm ci`.
2. Provide a private `.env` with PostgreSQL connection keys, `SESSION_SECRET`, frontend origin, and shipping fee. Add Redis settings for the default store and SMTP settings for OTP delivery.
3. Start Redis with `docker compose up -d redis`, or explicitly select `SESSION_STORE=memory` for local development only.
4. Initialize a known PostgreSQL database through the existing TypeORM migrations only after operator approval. Do not enable `synchronize`.
5. Start with `npm run start:dev`; API and Swagger default to ports and paths documented in the root README.

The repository does not supply or disclose real passwords, SMTP credentials, session secrets, or API keys. `@nestjs/observe` is installed but not initialized.

## Key flows

### Registration and login

The client bootstraps a session/CSRF token, registers, receives the OTP by configured SMTP, verifies it, and logs in. Login rotates the session. The client then fetches a new CSRF token for writes. The CSRF override is limited to `development` and `test`.

### Catalog publication

An administrator creates a draft, adds at least one image and one active Variant, and publishes with `PATCH /api/v1/admin/products/{id}` and `{"isActive":true}`. Unpublish before removing the final image or deleting or deactivating the final active Variant. Those Variant operations serialize on the Product row. A simultaneous Product publication and draft Variant mutation can still race because the Product publication check does not share that lock.

### Custom manufacturing

The customer submits description, preferences/measurements, and validated photos. An admin moves the request into review, can request more information or reject it, or issues a seven-day quote from `UNDER_REVIEW`. All competing writes use transactions/locks to protect state transitions.

### Quote to order

The owning customer gets a server-calculated shipping preview, submits the displayed fee with an acceptance and address, and receives one `PENDING_PAYMENT` order with immutable money, address, and item snapshots. A changed fee returns `SHIPPING_PRICE_CHANGED` for reconfirmation.

### Demo payment

With mock mode explicitly enabled in development/test, the owning customer sends an idempotency key and `SUCCESS` or `FAILURE`. The server derives amount/currency from the order. No real payment integration exists.
