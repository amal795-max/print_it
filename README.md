# Print It backend

Print It is a NestJS and TypeScript backend for a 3D-printing and replacement-parts MVP. It implements cookie-session authentication, email OTP verification and password recovery, profile editing, public catalog browsing, Favorites, admin catalog management, private custom-manufacturing requests, quotes, catalog checkout, customer cancellation, admin fulfillment, persistent in-app notifications, and explicitly gated mock payments.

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
| `src/notifications/` | Recipient inbox, unread count, and read timestamps |
| `src/database/` | Entity registry, migrations, and guarded development seeding |
| `demo/` | Authenticated Arabic Catalog seeder, media recovery runbook, and WebP assets |
| `test/` | PostgreSQL E2E suites, opt-in performance smoke test, and demo tooling tests |
| `docs/api/` | Target and implemented API contracts plus handoffs |
| `docs/architecture/` | Editable ERD sources and schema rules |
| `docs/submission/` | Final Demo Day deliverables |
| `.github/workflows/ci.yml` | Backend verification and PostgreSQL E2E |

## Local setup

Node.js 22 is the supported runtime and the CI version. Install dependencies with `npm ci` and use a PostgreSQL database. For Redis-backed sessions, start local Redis with `docker compose up -d redis` or configure an existing instance. The root Compose file provides Redis only. For isolated local development, use `SESSION_STORE=memory`.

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

The development seeder requires `NODE_ENV=development`, `PRINT_IT_DEV_SEED=1`, a numeric loopback `DB_HOST`, and a disposable migrated database named `print_it_dev`. Set `DEV_SEED_CUSTOMER_*` and `DEV_SEED_ADMIN_*` privately with the suffixes `FULL_NAME`, `EMAIL`, `PHONE`, and `PASSWORD`. Build with `npm run build` and run the compiled seeder with `node dist/database/seed-dev.cli.js`.

## Object storage

`STORAGE_DRIVER=local` is the default for development and tests. It stores Catalog images in `.product-image-uploads/` and request photos in `.custom-request-uploads/`. Use `STORAGE_DRIVER=s3` on Render for persistent media. Create two private buckets in Supabase, set the S3 endpoint, region, and access keys privately, and review the existing files before switching. Neon remains the application PostgreSQL database. [Configuration, migration, rollback, and smoke test](docs/architecture/OBJECT_STORAGE.md)

## Account management and password recovery

Verified users can update their own name and phone and change their password. Anonymous clients can request and redeem a separate email reset code after CSRF bootstrap. Changes and resets revoke all sessions for that account. Login once after upgrading from a build that issued sessions without a credential version.

Apply TypeORM migration `1795824007000-AddAccountRecovery.ts` before serving this build. Set the optional `PASSWORD_RESET_SECRET` to a shared 32-byte hex key or use the key derived from `SESSION_SECRET`. SMTP remains the default. With `MAIL_PROVIDER=apps_script`, publish the updated existing Apps Script deployment before a hosted recovery test. Redis and development memory sessions work independently of the optional BullMQ worker and monitoring stack. [Frontend handoff and deployment order](docs/api/FRONTEND_ACCOUNT_RECOVERY.md) · [Apps Script integration](integrations/apps-script/README.md)

## In-app notifications Swagger demo

On an approved local PostgreSQL target, run `npm run migration:run` before starting this version. Migration `1795824006000` adds the notifications table. To revert that migration on a disposable target where it is the latest applied migration, run `npm run migration:revert`. Reverting drops the stored inbox and read timestamps. Reapply with `npm run migration:run`.

Start the development backend with `SESSION_STORE=memory`, `MOCK_PAYMENTS_ENABLED=true`, `CSRF_DISABLED=false`, and `ORDER_NOTIFICATIONS_ENABLED=false`. Use a migrated database with a published in-stock variant, an existing verified Admin, and two existing verified customers. The in-app demo uses those accounts to avoid OTP delivery and can run with PostgreSQL as its only external service.

1. Open [local Swagger UI](http://localhost:3003/api/docs) in a customer browser profile. Execute `GET /auth/csrf-token`, paste the result into **Authorize → CsrfToken**, and use `POST /auth/login` with the existing customer credentials. Run `GET /auth/csrf-token` again and replace the token in **Authorize**. The browser supplies the session cookie.
2. Use `GET /products` and `GET /products/{id}` to find an active in-stock variant. Execute `POST /orders` with a new `Idempotency-Key`, an item with that variant ID and quantity 1, and the required shipping address. With the returned order ID and a new idempotency key, execute `POST /orders/{id}/payment-attempts` with `{"testScenario":"SUCCESS"}`. The order becomes `CONFIRMED`.
3. Open local Swagger in a separate Admin profile. Bootstrap CSRF, log in with the verified Admin, and refresh the token for that profile.
4. In the Admin profile, execute `PATCH /admin/orders/{id}` with `{"status":"READY_FOR_DELIVERY"}` for the stock-only order.
5. Back in the customer profile, execute `GET /notifications?page=1&limit=20` and find the Arabic notification by `orderId`. Record its notification `id` and check `GET /notifications/unread-count`.
6. Execute `PATCH /notifications/{id}/read` with the notification UUID, session CSRF token, and an empty body. Compare `readAt` on a repeated PATCH and verify the count decreases by one.
7. In a third profile, log in as the second customer and refresh their CSRF token. Check their inbox and try the same `PATCH /notifications/{id}/read`. Expect `404 NOT_FOUND` for the first customer's notification.

The backend API is implemented independently of the customer and Admin frontends. The Swagger recipe uses the backend directly. Frontend UI integration remains unverified. [Notification contract and examples](docs/api/API_HANDOFF.md#persistent-in-app-notifications)

## Optional local order notification demo

The Admin fulfillment route can enqueue an order-status email after PostgreSQL commits the transition. The API waits up to one second for Redis to acknowledge the enqueue. A separate worker handles delivery. The queue defaults to disabled and is available only in `development` or `test`, with an explicit numeric loopback Redis address and port. Production mode and Render disable the feature. The worker also requires a numeric loopback `DB_HOST`.

Use Node.js 22, Redis 7, and a migrated local PostgreSQL database with a verified Admin and a `CONFIRMED` order. Install dependencies with `npm ci` and run `npm run build` once. Start a disposable Redis instance in its own terminal.

```bash
redis-server --bind 127.0.0.1 --port 56379 --save '' --appendonly no
```

Export the same settings in the backend and worker terminals. Replace the illustrative database name and username with your local values. The worker reads exported environment variables.

```bash
export NODE_ENV=development DB_HOST=127.0.0.1 DB_PORT=5432
export DB_NAME=print_it_db DB_USERNAME=postgres
read -rsp 'Local database password: ' DB_PASSWORD; printf '\n'; export DB_PASSWORD
export ORDER_NOTIFICATIONS_ENABLED=true
export ORDER_NOTIFICATIONS_REDIS_HOST=127.0.0.1 ORDER_NOTIFICATIONS_REDIS_PORT=56379
export ORDER_NOTIFICATIONS_SMTP_SEND=false
```

Start the backend in the first terminal with in-memory sessions for this demo.

```bash
export SESSION_STORE=memory SESSION_SECRET="$(openssl rand -hex 32)" PORT=3003
node dist/main.js
```

Leave the worker stopped for the first request so you can see the job waiting. In another terminal with `curl` and `jq`, enter the local fixture credentials and order ID. The request logs in, refreshes the CSRF token for the new session, and advances the order to `IN_PROGRESS`.

```bash
read -rp 'Confirmed order UUID: ' ORDER_ID
(
  set -euo pipefail
  api=http://127.0.0.1:3003/api/v1
  cookies=$(mktemp)
  trap 'rm -f "$cookies"' EXIT
  read -rp 'Local admin email: ' ADMIN_EMAIL
  read -rsp 'Local admin password: ' ADMIN_PASSWORD; printf '\n'
  export ADMIN_EMAIL ADMIN_PASSWORD
  csrf() { curl -fsS -b "$cookies" -c "$cookies" "$api/auth/csrf-token" | jq -er .csrfToken; }
  token=$(csrf)
  jq -n '{email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD}' |
    curl -fsS -b "$cookies" -c "$cookies" -H "X-CSRF-Token: $token" \
      -H 'Content-Type: application/json' -d @- "$api/auth/login" >/dev/null
  unset ADMIN_EMAIL ADMIN_PASSWORD
  token=$(csrf)
  curl -fsS -b "$cookies" -X PATCH -H "X-CSRF-Token: $token" \
    -H 'Content-Type: application/json' -d '{"status":"IN_PROGRESS"}' \
    "$api/admin/orders/$ORDER_ID" | jq '{id, status}'
)
QUEUE=bull:print-it-order-notifications
JOB_ID="$ORDER_ID--CONFIRMED--IN_PROGRESS"
redis-cli -h 127.0.0.1 -p 56379 LRANGE "$QUEUE:wait" 0 -1
```

Start the separate worker in the terminal with the exported database and queue settings.

```bash
npm run worker:notifications
```

The worker logs a dry run and completion. Inspect the event stream for `waiting`, `delayed` (retry), `completed`, or `failed`. The job hash shows the number of attempts made (`atm`), the return value, and the last recorded failure reason. The `ZSCORE` commands show current membership in the corresponding sets.

```bash
redis-cli -h 127.0.0.1 -p 56379 XREVRANGE "$QUEUE:events" + - COUNT 20
redis-cli -h 127.0.0.1 -p 56379 HMGET "$QUEUE:$JOB_ID" atm returnvalue failedReason
redis-cli -h 127.0.0.1 -p 56379 ZSCORE "$QUEUE:completed" "$JOB_ID"
redis-cli -h 127.0.0.1 -p 56379 ZSCORE "$QUEUE:failed" "$JOB_ID"
redis-cli -h 127.0.0.1 -p 56379 ZSCORE "$QUEUE:delayed" "$JOB_ID"
```

Press `Ctrl+C` in the worker terminal to stop it. The worker handles `SIGINT` and `SIGTERM` and gives active work up to 15 seconds to finish shutting down. Press `Ctrl+C` in the Redis terminal after the demo. To see retries and a terminal failure with synthetic data, run the disposable-service test in the submission guide. [Local Redis and worker verification](docs/submission/TESTING.md#optional-local-order-notification-demo)

Dry-run mode logs order and transition identifiers. For a controlled local SMTP check, set `ORDER_NOTIFICATIONS_SMTP_SEND=true` in the worker terminal with `NODE_ENV=development`, export `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM` as appropriate, and restart the worker. Use a fixture customer address you control. `NODE_ENV=test` forces dry run even when the SMTP flag is set.

Each job contains the order ID and the actual previous and next statuses. The worker reads the current order and verified customer from PostgreSQL and skips an outdated status or an ineligible recipient. BullMQ uses at-least-once processing with three attempts and exponential delays of one and two seconds. The deterministic ID suppresses duplicates while the original job is retained. BullMQ prunes completed and failed jobs as new jobs finish, using a 24-hour age limit and a 1,000-job count limit for each state. If SMTP accepts a message and the worker fails before recording completion, a retry can send a duplicate.

Email enqueue is best-effort after commit. A crash or Redis outage in that gap can lose the email job, and a timed-out Redis command may already have been accepted. The order update and in-app notification are already committed, and enqueue failures appear in the backend log.

## Verification

```bash
npm run lint
NODE_ENV=test npm test
NODE_ENV=test npm run test:cov
npx tsc --noEmit
npm run build
git diff --check
npm run audit:production
npm run audit:dependencies
```

`npm run test:e2e` runs 24 standard cases through Nest HTTP and migrated disposable PostgreSQL 16 databases. The Catalog Orders and Custom Manufacturing suites verify real database contention, rollback, ownership, fulfillment, and in-app notifications with authenticated sessions and CSRF. Object storage E2E uses a loopback S3 fixture. Set `PRINT_IT_E2E_REDIS_PORT` to enable the worker regressions and account lifecycle suite with Redis-backed sessions. [Local E2E setup](docs/submission/TESTING.md#postgresql-e2e)

- **Local verification.** The notifications worktree passed 411 unit, offline, CLI, and HTTP tests, 23 standard PostgreSQL cases, and two Redis worker regressions. V8 measured 80.19% line, 72.15% branch, 81.35% function, and 79.90% statement coverage. [Testing evidence](docs/submission/TESTING.md#persistent-notification-verification) · [Historical performance measurements](docs/submission/PERFORMANCE_OPTIMIZATION.md)
- **GitHub Actions.** The updated workflow uploads coverage reports, enables notification E2E with Redis 7 and PostgreSQL 16, and publishes dependency audit outcomes. Local verification covers the checks. The submitted baseline has historical hosted CI evidence. [Workflow and audit findings](docs/submission/CI_CD.md)
- **Hosted demonstration.** The project handoff records manual confirmation of a real verification email via Google Apps Script on Render. Hosted checkout, browser integration, and hosted performance are outside the recorded automated evidence. [Deployment and verification](docs/submission/CI_CD.md)

## Important boundaries

- Mock payments make no banking or payment-provider call. Their write route requires `MOCK_PAYMENTS_ENABLED=true` and `NODE_ENV=development` or `test`.
- Catalog images are retrieved at `/media/{key}` outside the API prefix. Published images are public, and draft images require a verified administrator session. Request photos require a verified owner or administrator session in both storage modes.
- The Render Free demo uses Neon PostgreSQL, Redis-backed sessions and Google Apps Script OTP delivery. Local SMTP is supported. [Deployment and verification](docs/submission/CI_CD.md)
- Optional local Prometheus and Grafana monitoring is off by default. It is available with `METRICS_ENABLED=true` in development or test. [Local monitoring](docs/monitoring/README.md)
- Render Free can discard uploads made in local mode. The operator CLI seeds Arabic products and variants and can recover seed-managed Catalog images. Preview a local repair with `npm run seed:catalog -- --base-url http://localhost:3003 --repair-media`. Apply with `--apply` and add `--confirm-remote` with the exact origin for a hosted backend. [Catalog seeding and recovery runbook](demo/README.md)
- The in-app inbox records new Admin fulfillment transitions. Earlier transitions have no backfill. The separate BullMQ email worker is an optional local demonstration. WebSockets, production payment gateways, and load testing are outside the implemented submission scope.
