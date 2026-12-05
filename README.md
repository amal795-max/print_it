# Print It backend

Print It is a NestJS and TypeScript backend for a 3D-printing and replacement-parts MVP. It implements cookie-session authentication, email OTP verification, public catalog browsing, Favorites, admin catalog management, private custom-manufacturing requests, quotes, catalog checkout, customer cancellation, admin fulfillment, and explicitly gated mock payments.

## Project repositories

| Repository | Responsibility | Local port |
| --- | --- | --- |
| [Backend](https://github.com/amal795-max/print_it) | NestJS API, PostgreSQL schema, and backend submission evidence | `3003` |
| [Customer frontend](https://github.com/160442/printit-project) | Customer storefront, account, custom requests, and checkout | `3002` |
| [Admin Dashboard](https://github.com/160442/printit-dashboard) | Admin interface for Catalog and operations | `3001` |

Each frontend has its own repository and release lifecycle. For Customer frontend development against the local backend, set `VITE_PROXY_TARGET=http://localhost:3003` in the Customer frontend configuration. Its Vite server proxies `/api` and `/media`. The Admin Dashboard's Vite proxy targets Render in its checked-in configuration.

## Demo Day submission

The 11 deliverables below are also listed in the [submission index](docs/submission/README.md). The reviewed backend baseline is `master` at `bf17eee`, following PR #27. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672)

1. [Repository organization](#repository-map)
2. [System architecture](docs/submission/SYSTEM_ARCHITECTURE.svg)
3. [Implemented Swagger JSON](docs/api/swagger.json) and [Frontend API compatibility review](docs/submission/API_COMPATIBILITY.md)
4. [Project overview](docs/submission/PROJECT_OVERVIEW.md)
5. [Database design notes](docs/submission/DATABASE_DESIGN.md) and [ERD](docs/submission/DATABASE_ERD.svg)
6. [Testing evidence](docs/submission/TESTING.md)
7. [CI/CD process](docs/submission/CI_CD.md) and [workflow](.github/workflows/ci.yml)
8. [Backend source](src/) and [demo tooling](demo/)
9. [Performance optimization](docs/submission/PERFORMANCE_OPTIMIZATION.md)
10. [Role and permission design](docs/submission/ROLE_PERMISSION_DESIGN.svg)
11. [AI tools disclosure](docs/submission/AI_TOOLS.md)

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
| `demo/` | Authenticated Arabic Catalog seeder, media recovery runbook, and WebP assets |
| `test/` | PostgreSQL E2E suites, opt-in performance smoke test, and demo tooling tests |
| `docs/api/` | Target and implemented API contracts plus handoffs |
| `docs/architecture/` | Editable ERD sources and schema rules |
| `docs/submission/` | Final Demo Day deliverables |
| `.github/workflows/ci.yml` | Backend verification and PostgreSQL E2E |

## Local setup

Use Node.js 22 (the CI version), npm, and a PostgreSQL database. Install dependencies with `npm ci`. For Redis-backed sessions, start local Redis with `docker compose up -d redis` or configure an existing instance. The Compose file provides Redis only. For isolated local development, use `SESSION_STORE=memory`.

Create a private, gitignored `.env` using the example below. Fill in the PostgreSQL password, session secret, and SMTP settings for your environment.

```dotenv
NODE_ENV=development
PORT=3003
FRONTEND_URL=http://localhost:3002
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

The app keeps TypeORM `synchronize: false`. On a fresh local setup, confirm the PostgreSQL target and obtain explicit operator approval before running `npm run migration:run` to initialize the schema. With the database and session store ready, run `npm run start:dev`.

The example uses the backend's fallback port `3003`. The server accepts one CORS origin through `FRONTEND_URL` and falls back to `http://localhost:3001` when it is unset. The example selects the Customer frontend on `3002`.

- API at `http://localhost:3003/api/v1`
- Swagger UI at `http://localhost:3003/api/docs`
- Swagger JSON at `http://localhost:3003/api/docs-json`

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

`npm run test:e2e` runs four Favorites and four Catalog Orders cases through Nest HTTP and disposable PostgreSQL 16 databases initialized by the migrations. Orders E2E covers authentication, CSRF, server-side pricing, idempotency, ownership, cancellation, simulated payment, and Admin fulfillment. [Local E2E setup](docs/submission/TESTING.md#postgresql-e2e)

- **Local verification.** The PR #27 evidence records 386 passing unit and HTTP tests and eight passing PostgreSQL E2E cases. The separate opt-in smoke test measured p50/p95 for sequential Category and Product listings on loopback. [Testing evidence](docs/submission/TESTING.md) · [Performance measurements](docs/submission/PERFORMANCE_OPTIMIZATION.md)
- **GitHub Actions.** Both `verify` and `postgres-e2e` passed on `master` at `bf17eee`. The workflow verifies the backend through disposable services and has no deployment step. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672)
- **Hosted demonstration.** The project handoff records manual confirmation of a real verification email via Google Apps Script on Render. Hosted checkout, browser integration, and hosted performance are outside the recorded automated evidence. [Deployment and verification](docs/submission/CI_CD.md)

## Important boundaries

- Mock payments make no banking or payment-provider call. Their write route requires `MOCK_PAYMENTS_ENABLED=true` and `NODE_ENV=development` or `test`.
- Custom Request attachments use private local storage. Catalog images use separate local storage and are retrieved at `/media/{key}` outside the API prefix. Published images are public, and draft images require a verified administrator session.
- The Render Free demo uses Neon PostgreSQL, Redis-backed sessions and Google Apps Script OTP delivery. Local SMTP is supported. [Deployment and verification](docs/submission/CI_CD.md)
- `@nestjs/observe` is a dependency but is not registered or initialized; this repository does not establish active Observe instrumentation.
- Render Free can discard local uploads on a restart, redeploy, or spin-down. The operator CLI seeds Arabic products and variants and can recover seed-managed Catalog images. Preview a local repair with `npm run seed:catalog -- --base-url http://localhost:3003 --repair-media`. Apply with `--apply` and add `--confirm-remote` with the exact origin for a hosted backend. [Catalog seeding and recovery runbook](demo/README.md)
- Background jobs, WebSockets, production payment gateways, persistent media storage, and load testing are outside the implemented submission scope.
