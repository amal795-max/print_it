# Print It — Agent instructions

## Project overview

Print It is a NestJS + TypeScript backend for a 3D-printing / replacement-parts MVP. It uses TypeORM, PostgreSQL, `express-session` with Redis by default, and Vitest. Preserve the existing architecture and prioritize small, reviewable changes.

## Sources of truth

- `docs/api/openapi.yaml`: **canonical target API contract** for agreed features, including some not implemented yet. Match its paths, DTOs, status codes, permissions, and responses when implementing a feature. If a requirement is unclear or conflicts with implemented security or the database, report the discrepancy; do not silently change the contract.
- `swagger.yaml` is the source for runtime documentation at `/api/docs` and `/api/docs-json`. `src/http.config.ts` limits the served spec to the implemented Auth routes and `GET /api/v1/admin/users`. Update the runtime documentation when an API is implemented or changed. Do not mark planned routes as implemented.
- `docs/architecture/README.md` links the current and historical ERDs. `docs/architecture/schema_review.sql` and `docs/architecture/ERD_RULES_AR.md` describe the target schema and business rules. Coordinate updates with database changes and flag inconsistencies.
- `docs/api/FRONTEND_AUTH_HANDOFF_AR.md` gives frontend integration notes. Use the server implementation to verify current behavior and the canonical OpenAPI to verify the agreed target.

## Code organization and ownership

- Existing Auth and Users modules stay separate.
- `src/catalog/` contains categories, products, variants, and images.
- `src/custom-requests/` contains custom requests and attachments.
- `src/quotes/` contains quotes.
- `src/orders/` contains orders, order items, and order-item reviews.
- `src/payments/` contains payment attempts.
- A feature folder containing entities does **not** imply an implemented NestJS module, controller, service, or API endpoint. Add those alongside feature work rather than empty scaffolding.

## API, authentication and security

- API prefix: `/api/v1` (Swagger may show unprefixed paths with a server entry).
- Authentication uses server-side cookie sessions. Redis is the default store, and `SESSION_STORE=memory` is available for local development. The cookie defaults to `sid` with `HttpOnly` and `SameSite=Strict`. Cross-site deployment needs explicit review.
- Global session-bound CSRF protection applies to unsafe Nest HTTP methods. Obtain a token from `GET /api/v1/auth/csrf-token`, then send `X-CSRF-Token` with the matching cookie on writes. Login regenerates the session; clients must fetch a fresh CSRF token after login.
- Public registration must always create a `CUSTOMER`; never accept caller-selected `ADMIN` roles.
- Preserve atomic, single-use OTP verification, generic resend responses, throttling, and the delivery-failure safety behavior.
- Avoid leaking passwords, OTPs, session IDs, API keys, or `.env` contents in logs, tests, screenshots, commits, or reports.

## Database rules

- DB identifiers use `snake_case`; TypeScript/API property names generally use `camelCase` (for example, `fullName` / `full_name`).
- Preserve existing TypeORM migrations once merged. Add a **new timestamped migration** for schema changes; never rewrite applied migrations.
- Keep Nest entity registration, the shared registry in `src/database/foundation-entities.ts`, and `src/data-source.ts` / TypeORM CLI registration consistent.
- Preserve declared foreign keys, uniqueness and check constraints, and use PostgreSQL transactions where multi-table consistency is required.
- Store money with the project's decimal/numeric convention; do not silently convert monetary values to floating point or minor units.
- Do not run database migrations or destructive database operations without explicit permission and a known target database. Keep TypeORM `synchronize: false`.

## Development and verification

- Review adjacent implementations and tests before making changes.
- Prefer focused work over broad refactoring; do not change unrelated files or API behavior.
- Run, as relevant: `npm test`, `npm run build`, and `git diff --check`. Verify both OpenAPI documents if editing specifications.
- When changing session/CSRF/OTP or concurrency logic, add HTTP-level or integration-oriented regression tests. Mocked tests do not substitute for live PostgreSQL/Redis/SMTP verification.
- After work, report changed files, checks, runtime-vs-contract discrepancies, and important limitations.
- Do not commit, push, merge, edit secrets, or execute migrations unless explicitly instructed.

## Observability

`@nestjs/observe` is listed in `package.json` but is not registered. Optional local Prometheus metrics live in `src/monitoring/` behind `METRICS_ENABLED` (off by default) with a loopback Prometheus/Grafana Compose stack under `monitoring/`. Do not enable metrics on public Render. See `docs/monitoring/README.md`. Use available logs, tests, and reproducible requests, and flag any production behavior that remains unverified.
