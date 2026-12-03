# Database design and ERD verification

The exported [DATABASE_ERD.svg](DATABASE_ERD.svg) represents the implemented PostgreSQL schema after all nine existing TypeORM migrations. No migration was executed or edited while preparing it.

## Verification basis

- `src/users/user.entity.ts`
- the 12 entities registered by `src/database/foundation-entities.ts`
- `src/data-source.ts`, which registers `User` plus the foundation entities
- migrations `1732700000000` through `1795824005000`
- entity/migration metadata tests in `src/database/foundation-entities.spec.ts` and `src/database/foundation-migrations.spec.ts`
- the v1.4 Mermaid/Draw.io sources and schema rules in `docs/architecture/`

The registry, data source, and migrations agree on 13 application tables: users, categories, products, product variants, product images, user favorites, custom requests, request attachments, quotes, orders, order items, payment attempts, and order-item reviews.

## Important implemented rules

- UUID primary keys and snake-case database columns.
- SYP money uses `NUMERIC(12,2)` and is represented as decimal strings in TypeScript/API responses.
- Case-normalized unique user email index and unique phone constraint.
- Product variant mode/stock checks and normalized unique material/color specifications per product.
- One quote per custom request; exactly one catalog-variant or quote source per order item; one review per order item.
- Order and line math checks, payment idempotency, and at most one successful payment per order.
- Foreign keys use the declared `RESTRICT`, `SET NULL`, or `CASCADE` behavior shown in the ERD.

## Consistency findings

- The favorites migration now exists (`1795824004000`), although older architecture prose described it as future work. The submission ERD treats it as implemented.
- The v1.4 Mermaid source originally omitted the implemented `otp_hash` and `otp_expires_at` columns. It was corrected before this export; OTP data is in PostgreSQL, while Redis stores sessions.
- `docs/architecture/schema_review.sql` remains review DDL rather than an executable migration history. Migrations and entities are authoritative for the export.
- Several schema-backed areas do not yet have APIs. A table/entity must not be interpreted as an implemented endpoint.

No live database introspection was performed, so migration application state and production data were not verified.
