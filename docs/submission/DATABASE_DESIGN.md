# Database design and ERD verification

The exported ERD represents the implemented PostgreSQL schema after eleven TypeORM migrations. The seeder and media repair use the existing Admin HTTP API and require no schema changes. [Database ERD](DATABASE_ERD.svg)

## Verification basis

- `src/users/user.entity.ts`
- the 15 entities registered by `src/database/foundation-entities.ts`
- `src/data-source.ts`, which registers `User` plus the foundation entities
- migrations `1732700000000` through `1795824007000`
- entity/migration metadata tests in `src/database/foundation-entities.spec.ts` and `src/database/foundation-migrations.spec.ts`
- the v1.4 Mermaid/Draw.io sources and schema rules in `docs/architecture/`

The registry, data source, and migrations agree on 16 application tables covering users, categories, products, product variants, product images, user favorites, custom requests, request attachments, quotes, orders, order items, payment attempts, order-item reviews, notifications, password reset challenges, and account rate limits.

## Important implemented rules

- UUID primary keys and snake-case database columns.
- SYP money uses `NUMERIC(12,2)` and is represented as decimal strings in TypeScript/API responses.
- Case-normalized unique user email index and unique phone constraint.
- Product variant mode/stock checks and normalized unique material/color specifications per product.
- One quote per custom request; exactly one catalog-variant or quote source per order item; one review per order item.
- Order and line math checks, payment idempotency, and at most one successful payment per order.
- Foreign keys use the declared `RESTRICT`, `SET NULL`, or `CASCADE` behavior shown in the ERD.

## Persistent notifications

`notifications` stores the Arabic title and message, order status, creation time, and nullable read time. Each row references its recipient in `users` and the associated `orders` row. Both foreign keys cascade when the referenced row is deleted. The backend derives the recipient from the locked, persisted order and creates the row with the same TypeORM transaction manager as the fulfillment update.

The current forward-only fulfillment model reaches each destination status at most once per order, so `UNIQUE (order_id, order_status)` protects each notification in PostgreSQL. Check constraints limit the type and destination statuses. The recipient, creation time, and UUID index supports newest-first pagination. A partial recipient and UUID index covers rows where `read_at IS NULL`. Reading a notification updates only a matching unread row, with PostgreSQL preserving its first timestamp when requests race.

Migration `1795824006000` is additive and leaves earlier orders and transitions without backfill. Reverting that migration drops the notifications table, its indexes, and inbox data. Apply it before starting this version, and revert the application before dropping the table if rolling back a deployment. [Migration and local demo](../../README.md#in-app-notifications-swagger-demo)

## Account security

`users.credential_version` starts at 1 for existing and new accounts. PostgreSQL queries validate the version on protected requests, including draft media access. A password update increments the version and clears its reset code digest in the same transaction. Issuance metadata preserves the current resend cooldown. A deliberate rollback of the migration removes the version and recovery state while retaining existing user records and password hashes.

`password_reset_challenges` uses the user ID as its key and cascades on user deletion. It stores a 32-byte keyed digest, challenge ID, issued and expiry times, bounded attempt count, and delivery state. `account_rate_limits` uses keyed bucket identifiers and expiry timestamps to enforce shared IP and account limits, including unknown emails. Registration OTP remains in its existing user columns. [Migration](../../src/database/migrations/1795824007000-AddAccountRecovery.ts)

## Consistency findings

- The favorites migration now exists (`1795824004000`), although older architecture prose described it as future work. The submission ERD treats it as implemented.
- The v1.4 Mermaid source originally omitted the implemented `otp_hash` and `otp_expires_at` columns. It was corrected before this export; OTP data is in PostgreSQL, while Redis stores sessions.
- The v1.4 Mermaid and Draw.io files record the design before persistent notifications. The review DDL includes the account additions, and the submission SVG reflects both migrations. Migrations and entities are authoritative for the implemented schema.
- Favorites, catalog checkout, customer cancellation, and administrator fulfillment use the existing schema. The order-item review table exists while review endpoints remain pending.
- Neon retains Catalog and attachment metadata independently of media bytes. The local and S3 drivers use the same keys and relationships. Database rollback triggers best-effort object cleanup. [Object storage consistency](../architecture/OBJECT_STORAGE.md#failure-handling-and-consistency)

On `master` at `bf17eee`, GitHub Actions applied all nine migrations in disposable PostgreSQL 16 and passed both Favorites and Orders E2E. Orders E2E verifies persisted price snapshots, order ownership, idempotent replay, and stock deduction after a simulated payment. Hosted Neon migration state and data were outside that test. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672) · [Testing evidence](TESTING.md)
