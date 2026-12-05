# Print It backend

Print It is a NestJS and TypeScript backend for a 3D-printing and replacement-parts MVP. It implements cookie-session authentication, email OTP verification, public catalog browsing, Favorites, admin catalog management, private custom-manufacturing requests, quotes, catalog checkout, customer cancellation, admin fulfillment, and explicitly gated mock payments.

## Demo Day submission

The [submission index](docs/submission/README.md) links all 11 backend deliverables.

- [Project overview](docs/submission/PROJECT_OVERVIEW.md)
- [System architecture](docs/submission/SYSTEM_ARCHITECTURE.svg)
- [Implemented Swagger JSON](docs/api/swagger.json)
- [Frontend API compatibility review](docs/submission/API_COMPATIBILITY.md)
- [Database design notes](docs/submission/DATABASE_DESIGN.md) and [ERD](docs/submission/DATABASE_ERD.svg)
- [Testing evidence](docs/submission/TESTING.md)
- [CI/CD process](docs/submission/CI_CD.md)
- [Performance optimization](docs/submission/PERFORMANCE_OPTIMIZATION.md)
- [Role and permission design](docs/submission/ROLE_PERMISSION_DESIGN.svg)
- [AI tools disclosure](docs/submission/AI_TOOLS.md)

The canonical target contract is [docs/api/openapi.yaml](docs/api/openapi.yaml). It contains planned work. The runtime contract is [swagger.yaml](swagger.yaml), and its implemented export is [docs/api/swagger.json](docs/api/swagger.json).

## Repository map

| Path | Purpose |
| --- | --- |
| `src/authentication/`, `src/users/` | Sessions, CSRF, OTP, roles, users |
| `src/catalog/` | Category and Favorites APIs |
| `src/products/`, `src/product-variants/`, `src/product-images/` | Public and Admin products, variants, uploads, published and draft image delivery |
| `src/custom-requests/` | Customer submissions and private attachments |
| `src/quotes/`, `src/orders/`, `src/payments/` | Quote, order, and demo-payment workflows |
| `src/database/` | Entity registry, migrations, and guarded development seeding |
| `demo/` | Authenticated Catalog seeder, media recovery runbook, and WebP assets |
| `docs/api/` | Target and implemented API contracts plus handoffs |
| `docs/architecture/` | Editable ERD sources and schema rules |
| `docs/submission/` | Final Demo Day deliverables |
| `.github/workflows/ci.yml` | Verification-only CI; no deployment |

## Local setup

Requirements: Node.js 22 or newer, npm, PostgreSQL, and Redis unless using the development-only memory session store. `docker-compose.yml` starts Redis only.

```bash
npm ci
docker compose up -d redis
npm run start:dev
```

Create a private, gitignored `.env`. Never commit its values. Required or commonly used keys are:

```dotenv
NODE_ENV=development
PORT=3002
FRONTEND_URL=http://localhost:3001
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=postgres
DB_PASSWORD=
DB_NAME=print_it_db
SESSION_SECRET=
SESSION_STORE=redis
REDIS_HOST=localhost
REDIS_PORT=6379
MAIL_PROVIDER=smtp
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
MAIL_FROM=
SHIPPING_FEE_SYP=300.00
MOCK_PAYMENTS_ENABLED=false
```

For isolated local development, `SESSION_STORE=memory` avoids Redis and is explicitly not for production. The application keeps TypeORM `synchronize: false`; run migrations only against a known database with explicit operator approval.

With the example `PORT=3002`, use these local endpoints. The application falls back to port 3003 when `PORT` is unset.

- API: `http://localhost:3002/api/v1`
- Swagger UI: `http://localhost:3002/api/docs`
- Swagger JSON: `http://localhost:3002/api/docs-json`

Unsafe requests require the session cookie and `X-CSRF-Token` from `GET /api/v1/auth/csrf-token`. Login regenerates the session, so fetch a new token after login. The `CSRF_DISABLED=true` or `1` override applies only in `development` or `test`.

For OTP delivery on Render Free, see the [Apps Script setup and SMTP rollback guide](integrations/apps-script/README.md).

## Verification

```bash
npm run lint
npm test
npx tsc --noEmit
npm run build
git diff --check
```

`npm run test:e2e` exercises Favorites through the full Nest application and a disposable PostgreSQL 16 database. The suite applies migrations before running HTTP tests. GitHub Actions starts the service automatically. [Local E2E setup](docs/submission/TESTING.md#postgresql-e2e)

## Important boundaries

- Mock payments make no banking or payment-provider call. Their write route requires `MOCK_PAYMENTS_ENABLED=true` and `NODE_ENV=development` or `test`.
- Custom Request attachments use private local storage. Catalog images use separate local storage and are retrieved at `/media/{key}` outside the API prefix. Published images are public, and draft images require a verified administrator session.
- The Render Free demo uses Neon PostgreSQL, Redis-backed sessions and Google Apps Script OTP delivery. Local SMTP is supported. [Deployment and verification](docs/submission/CI_CD.md)
- `@nestjs/observe` is a dependency but is not registered or initialized; this repository does not establish active Observe instrumentation.
- After deployment, use the [Catalog seeding and media repair runbook](demo/README.md). Render Free can discard local uploads on a restart, redeploy, or spin-down.
