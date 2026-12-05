# Testing

## Automated suite organization

Unit and HTTP tests live beside the implementation they exercise. The PostgreSQL E2E suite lives in `test/` and runs with a separate Vitest configuration.

| Test layer | Locations | Actual scope |
| --- | --- | --- |
| Unit/DTO/controller | `src/**/*.spec.ts` | DTO validation/transforms, controller delegation, guards, authentication/OTP, money and workflow services |
| HTTP-oriented | `src/http.config.spec.ts` and feature HTTP specs | Nest HTTP with Supertest and service or repository doubles. Covers session and CSRF behavior, role and ownership checks, structured validation, request flows, and served Swagger. Favorites HTTP tests also compare the live Swagger document with the checked-in JSON. |
| Demo CLI | `test/catalog-seeder.spec.ts` | Production DTO validation and simulated Admin HTTP responses for session rotation, dry-run, pagination, throttling, draft creation, resume, ownership collisions, and replacement image verification. |
| OTP providers | `src/authentication/otp/*.spec.ts`, `test/apps-script-otp.spec.ts` | Provider selection, injected SMTP and Apps Script results, deadlines, resend and activation behavior, and Apps Script handler behavior. |
| Storage | `src/custom-requests/attachment-storage.spec.ts`, `src/product-images/product-image.storage.spec.ts` | Temporary files, path and symlink rejection, and attachment length checks. |
| Database-related/offline | `src/users/user.entity.spec.ts`, `src/database/*.spec.ts`, service specs | TypeORM metadata, generated SQL, ordered migration SQL, constraints/relations, transaction and locking behavior through mocks/offline data sources |
| PostgreSQL E2E | `test/favorites.e2e-spec.ts`, `test/orders.e2e-spec.ts` | Runs the full Nest HTTP stack and real TypeORM repositories against disposable databases with all application migrations. Covers Favorites and the Catalog Orders lifecycle. |
| Catalog performance smoke | `test/catalog-performance.e2e-spec.ts` | Opt-in sequential loopback requests against a seeded PostgreSQL database. Records Category and Product listing latency and validates Product pagination. |

## PostgreSQL E2E

After `npm ci`, start a fresh local PostgreSQL 16 container using the test credentials from CI. Run the test command once `pg_isready` reports that the server accepts connections.

```bash
docker run --rm --detach --name print-it-postgres-e2e \
  --publish 127.0.0.1:55439:5432 \
  --env POSTGRES_DB=print_it_e2e \
  --env POSTGRES_USER=print_it_e2e \
  --env POSTGRES_PASSWORD=print_it_e2e_local \
  postgres:16
docker exec print-it-postgres-e2e pg_isready -h 127.0.0.1 -U print_it_e2e -d print_it_e2e
PRINT_IT_E2E_PG_PORT=55439 npm run test:e2e
docker stop print-it-postgres-e2e
```

The shared harness requires an explicit loopback PostgreSQL port and the test bootstrap database. Each suite creates a uniquely named database from an empty template, applies all nine TypeORM migrations, and drops that database on teardown. The E2E runner and Nest test startup skip environment files and use in-memory sessions.

- **Favorites.** Four cases cover anonymous access, unverified login, session rotation and CSRF, invalid input, Customer and Admin ownership isolation, concurrent and repeated PUTs, idempotent DELETEs, visibility changes, stable pagination, and public product response fields.
- **Catalog Orders.** Four cases cover bcrypt login for seeded users, cookie sessions, post-login CSRF, and checkout of real `IN_STOCK` variants. They verify rejection of client prices, exact line totals and a single configured shipping fee, stock checks, a `201` creation and `200` replay with the original price snapshot, and `409 IDEMPOTENCY_KEY_REUSED` when quantities or the shipping address change. A second Customer can use the same key for their own order and receives `404` when reading or cancelling the first Customer's order. The Admin route returns `403` to a Customer with valid CSRF and `409` for invalid transitions. A successful test-only simulated payment confirms the order and deducts stock once, including on payment replay. Admin then advances it through ready for delivery, shipped, and delivered. The suite also exercises unpaid cancellation and verifies that paid and already-cancelled orders return `409` on cancellation.

The Orders list returns an integer at `pagination.total`, as described by runtime Swagger. The canonical `OrderList` references a shared schema that declares a decimal string. The canonical Customer order and payment routes also omit the `403` responses documented in runtime Swagger for role and CSRF rejection, where applicable. The E2E assertions capture the existing HTTP behavior. [Canonical OpenAPI](../api/openapi.yaml) · [Runtime Swagger](../../swagger.yaml)

## Submission verification

GitHub Actions ran after PR #27 merged to `master` at `bf17eee`. Both `verify` and `postgres-e2e` passed, including the step that applies the migrations and runs Favorites and Orders on disposable PostgreSQL 16. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672)

On 2026-12-06, PR #27 was verified locally on its evidence branch (base `20047ec`) with Node.js 24.22.1, npm 11.19.1, Vitest 4.1.12, and native PostgreSQL 16.15 on Ubuntu 24.04.5 LTS (x86-64). PostgreSQL ran in a fresh temporary cluster bound to `127.0.0.1:55439`. The unit and HTTP suite passed 386 tests across 40 files. The PostgreSQL suite passed eight cases across Favorites and Orders, with the opt-in performance case skipped in that run. The performance case passed on its separate run. [PR #27](https://github.com/amal795-max/print_it/pull/27) · [Performance smoke evidence](PERFORMANCE_OPTIMIZATION.md)

| Command | Local result |
| --- | --- |
| `npm ci --offline --no-audit --no-fund` | Installed the locked dependencies from the local cache. |
| `npm test` | Passed, 386 tests in 40 files. |
| `PRINT_IT_E2E_PG_PORT=55439 npm run test:e2e` | Passed, eight tests in two files. The opt-in performance case was skipped. |
| `npx tsc --noEmit` | Passed. |
| `npm run build` | Passed. |
| `npm run lint` | Passed with 37 existing source warnings. |
| `git diff --check` | Passed. |

## Optional local order notification demo

The notification tests run against a disposable loopback Redis 7 instance and the PostgreSQL 16 setup above. Start Redis in a separate terminal, then build the worker and run the opt-in E2E cases.

```bash
redis-server --bind 127.0.0.1 --port 56379 --save '' --appendonly no
```

```bash
npm run build
PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_E2E_REDIS_PORT=56379 \
  npm run test:e2e -- test/order-notifications.e2e-spec.ts
```

The suite starts a separate process from the built worker entry point. It verifies that checkout, payment, and a rejected Admin transition leave the queue empty. An approved transition creates one waiting job. A repeated enqueue with the same transition ID keeps that job unique. A brief table lock forces the first lookup to time out, and BullMQ moves the job through delayed retry to dry-run completion on attempt two. An invalid job reaches the failed state. A second test uses an unresponsive loopback socket to verify that the HTTP request still returns 200 and PostgreSQL retains the committed status.

On 2026-12-06, Node.js 22.23.5 passed 407 unit and HTTP tests and all 11 PostgreSQL E2E cases, including the two opt-in Redis cases and the optional catalog performance smoke. TypeScript, the Nest build, lint with 37 existing warnings, and `git diff --check` passed. In a separate production-mode startup check, the built HTTP server served Swagger with zero notification Redis connections. The standalone worker refused production startup and exited cleanly on `SIGTERM` when tested in development with an unresponsive local Redis endpoint. [Manual demo](../../README.md#optional-local-order-notification-demo)

## Manual OTP delivery

The project handoff records delivery of a real verification email via Apps Script on Render and a separate local SMTP delivery check. The automated provider tests use controlled responses. [Mail setup](../../integrations/apps-script/README.md)

## Coverage limits

The PostgreSQL E2E suites use seeded verification status and simulated payment success. The opt-in Redis suite verifies the local notification queue in dry-run mode. Actual order email delivery, Redis-backed sessions, OTP delivery, payment providers, media file delivery, browser behavior, and hosted infrastructure remain outside this automated evidence. The Catalog performance smoke covers public listings on loopback.
