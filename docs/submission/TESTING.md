# Testing

## Automated suite organization

Unit and HTTP tests live beside the implementation they exercise. The PostgreSQL E2E suite lives in `test/` and runs with a separate Vitest configuration.

| Test layer | Locations | Actual scope |
| --- | --- | --- |
| Unit/DTO/controller | `src/**/*.spec.ts` | DTO validation/transforms, controller delegation, guards, authentication/OTP, money and workflow services |
| HTTP-oriented | `src/http.config.spec.ts` and feature HTTP specs | Nest HTTP with Supertest and service or repository doubles. Covers session and CSRF behavior, role and ownership checks, structured validation, request flows, and served Swagger. Favorites HTTP tests also compare the live Swagger document with the checked-in JSON. |
| Demo CLI | `test/catalog-seeder.spec.ts` | Production DTO validation and simulated Admin HTTP responses for session rotation, dry-run, pagination, throttling, draft creation, resume, ownership collisions, and replacement image verification. |
| OTP providers | `src/authentication/otp/*.spec.ts`, `test/apps-script-otp.spec.ts` | Provider selection, injected SMTP and Apps Script results, deadlines, resend and activation behavior, and Apps Script handler behavior. |
| Storage | `src/custom-requests/attachment-storage.spec.ts`, `src/product-images/product-image.storage.spec.ts`, `src/storage/s3-bucket.spec.ts`, `test/object-storage.e2e-spec.ts` | Local filesystem regression, unsafe keys, S3 errors and deadlines, signed PUT/GET/DELETE against a loopback fixture, and media authorization with real PostgreSQL. |
| Database-related/offline | `src/users/user.entity.spec.ts`, `src/database/*.spec.ts`, service specs | TypeORM metadata, generated SQL, ordered migration SQL, constraints/relations, transaction and locking behavior through mocks/offline data sources |
| PostgreSQL E2E | `test/favorites.e2e-spec.ts`, `test/orders.e2e-spec.ts`, `test/custom-manufacturing.e2e-spec.ts` | Runs Nest HTTP and real TypeORM repositories against disposable PostgreSQL databases with all application migrations. Covers Favorites, Catalog Orders, Custom Manufacturing, and the persistent inbox. |
| PostgreSQL concurrency and rollback | `test/orders.e2e-spec.ts`, `test/custom-manufacturing.e2e-spec.ts` | Uses independent authenticated sessions and waits for PostgreSQL to report both requests blocked on a fixture transaction. Asserts committed rows, exact quantities, and transaction rollback. |
| Account recovery E2E | `test/account-recovery.e2e-spec.ts` | Real PostgreSQL and Redis sessions, concurrent changes and resets, transactional rollback, IP and account limits, mail failure, and legacy phone preservation. A controlled email double avoids external delivery. |
| Redis and worker integration | `test/order-notifications.e2e-spec.ts` | Uses real BullMQ and a separate worker with disposable Redis and PostgreSQL. Delivery runs in dry-run mode. A separate resilience case uses a stalled local TCP fixture. |
| Catalog performance smoke | `test/catalog-performance.e2e-spec.ts` | Opt-in sequential loopback requests against a seeded PostgreSQL database. Records Category and Product listing latency and validates Product pagination. |

## PostgreSQL E2E

CI runs the full E2E suite against a disposable native PostgreSQL 16 cluster with Redis on the same runner. The database seeder suite requires a direct loopback connection and visibility of the PostgreSQL backend process in the runner’s PID namespace. Use the [CI workflow](../../.github/workflows/ci.yml) to reproduce that setup locally. For the other PostgreSQL suites, this Docker setup uses the same test credentials.

```bash
docker run --rm --detach --name print-it-postgres-e2e \
  --publish 127.0.0.1:55439:5432 \
  --env POSTGRES_DB=print_it_e2e \
  --env POSTGRES_USER=print_it_e2e \
  --env POSTGRES_PASSWORD=print_it_e2e_local \
  postgres:16
docker exec print-it-postgres-e2e pg_isready -h 127.0.0.1 -U print_it_e2e -d print_it_e2e
PRINT_IT_E2E_PG_PORT=55439 npm run test:e2e -- --exclude test/database-seeders.e2e-spec.ts
docker stop print-it-postgres-e2e
```

The shared harness requires an explicit loopback PostgreSQL port and the test bootstrap database. It creates a uniquely named database from an empty template, applies all eleven TypeORM migrations, and drops the database on teardown. Orders and Custom Manufacturing create a fresh app and database per case so the real login throttle stays active with independent counters. The E2E runner and Nest test startup skip environment files. Most HTTP cases use in-memory sessions, and the account lifecycle suite uses the explicit disposable Redis port. Custom Manufacturing uses real local attachment storage rooted in a temporary directory, removed after each case.

- **Favorites.** Four cases cover anonymous access, unverified login, session rotation and CSRF, invalid input, Customer and Admin ownership isolation, concurrent and repeated PUTs, idempotent DELETEs, visibility changes, stable pagination, and public product response fields.
- **Catalog Orders.** Thirteen cases cover authenticated checkout, post-login CSRF, server-owned prices and exact decimal totals, order privacy, cancellations, simulated payments, Admin fulfillment, and the persistent inbox. Concurrent checkout with the same key stores one order and one item. Two customers who order the last unit produce one confirmed order and one pending order. PostgreSQL retains one successful attempt, zero units of the scarce variant, and a single deduction from the second variant in the cart. Two sessions paying for one order receive a replay with the same key or a conflict with different keys, with one successful attempt and one stock deduction. Competing Admin updates commit once and invalid transitions preserve the committed state. A failed payment preserves stock and can be followed by a successful payment. A case-local PostgreSQL constraint rejects the final confirmation write and verifies rollback of both the inventory update and payment attempt. Retrying the same key succeeds after removing the fixture constraint.
- **Custom Manufacturing.** Six cases cover upload and retrieval of a valid private PNG, Admin review and quoting, Customer quote and shipping preview, acceptance, one custom order and item, payment without catalog stock deduction, and Admin fulfillment through delivery. A second customer receives `404` for the private request, attachment, quote, shipping preview, decision, and order. The concurrent issuance case persists one quote, and concurrent acceptance returns the same committed order with one line. An expired or declined quote cannot create an order. A stale shipping fee rolls back the acceptance and permits a later retry.
- **Object storage.** A loopback S3 fixture exercises the real SDK and PostgreSQL. It verifies draft and published access, attachment ownership, private keys, signed uploads, deletion, missing objects, cleanup after an unacknowledged PUT, and interrupted downloads. Catalog HTTP tests cover temporary-file cleanup and validation, and feature tests cover database failures after object writes. [Separate Supabase smoke test](../architecture/OBJECT_STORAGE.md#isolated-supabase-smoke-test)

The object storage branch passed 460 unit and HTTP tests and 37 E2E tests on Node.js 22.23.5. The E2E run included disposable PostgreSQL 16, Redis 7, and the opt-in Catalog performance smoke. Lint, TypeScript, build, and OpenAPI validation also passed.

The Orders list returns an integer at `pagination.total`, as described by runtime Swagger. The canonical `OrderList` references a shared schema that declares a decimal string. The canonical Customer order and payment routes also omit the `403` responses documented in runtime Swagger for role and CSRF rejection, where applicable. The E2E assertions capture the existing HTTP behavior. [Canonical OpenAPI](../api/openapi.yaml) · [Runtime Swagger](../../swagger.yaml)

## Account lifecycle verification

Use Node.js 22 and the disposable PostgreSQL service above. Start an isolated Redis service with a loopback port and pass both ports to Vitest. The account suite runs without the notification worker and uses a controlled mail double.

```bash
docker run --rm --detach --name print-it-redis-e2e --publish 127.0.0.1:56379:6379 redis:7
PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_E2E_REDIS_PORT=56379 npm run test:e2e -- test/account-recovery.e2e-spec.ts
docker stop print-it-redis-e2e
```

The account cases verify protected profile updates and legacy phone preservation, concurrent phone uniqueness, correct and incorrect password changes, two-session revocation, stale login races, generic forgot responses, delivery failure and in-flight delivery, OTP isolation and expiry, cooldown and aggregate attempts, single consumption, and rollback. The unit and HTTP suites include CSRF, validation, old sessions, draft media access, and both permitted subjects through the Apps Script handler and mocked mail transports. [Frontend Swagger walkthrough](../api/FRONTEND_ACCOUNT_RECOVERY.md#local-swagger-walkthrough)

Local feature-branch verification on 2026-12-07 used Node.js 22.23.5, PostgreSQL 16.15, and Redis 7.0.15.

| Check | Result |
| --- | --- |
| Lockfile installation, lint, TypeScript, build | Passed. Lint emitted 28 warnings. |
| `NODE_ENV=test npm test` | 448 passed in 48 files |
| `npm run test:e2e -- --maxWorkers=2` with both disposable ports | 35 passed, including 10 account cases and two Redis worker cases. The opt-in performance smoke was skipped. |
| Migration up, down, and reapply | Applied all eleven migrations, reverted the account migration to the previous ten, and reapplied it with an existing user fixture and legacy phone intact. |
| Swagger and whitespace | Both YAML specifications and the runtime export passed OpenAPI 3.0 validation. The served runtime document matched the JSON export. The runtime spec has 60 operations on 43 paths. `git diff --check` passed. |

## Persistent notification verification

Local verification on 2026-12-06 used Node.js 24.22.1, Vitest 4.1.12, disposable PostgreSQL 16.15, and disposable Redis 7.0.15. The PostgreSQL HTTP run used in-memory sessions and disabled the email queue. The separate two-case Redis run used the existing dry-run worker and a stalled loopback connection.

| Check | Local result |
| --- | --- |
| `NODE_ENV=test npm test` | 411 passing tests in 43 files, including four notification HTTP cases |
| `NODE_ENV=test npm run test:cov` | 411 passing tests in 43 files |
| `PRINT_IT_E2E_PG_PORT=55439 npm run test:e2e` | 23 passing cases, with two Redis cases and the performance smoke skipped |
| `PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_E2E_REDIS_PORT=56379 npm run test:e2e -- test/order-notifications.e2e-spec.ts` | 2 passing Redis worker and stalled-connection cases |
| Full E2E with both disposable ports | 25 passing cases in four files, with the opt-in performance smoke skipped |
| TypeORM migration up, down, and reapply | Verified the table and indexes after apply, the original nine migrations and Orders table after revert, and successful reapplication |
| TypeScript, build, lint, and `git diff --check` | Passed. Lint reported 28 existing warnings. |
| Swagger validation and export parity | Both YAML documents and the JSON export passed the OpenAPI 3.0 meta-schema. The served `/api/docs-json` matched the checked-in JSON, with 56 operations on 40 paths. |

Ports in the commands above are reproducible examples. The local run selected free loopback ports. The notification cases confirm that a rejected transition leaves no new notification, a failing insert rolls back the order, competing transitions create one notification, and PostgreSQL rejects a duplicate directly. The Custom Manufacturing case covers all four notification statuses. The inbox cases cover a new session, tied timestamps, stale CSRF, anonymous access, cross-customer and Admin isolation, concurrent and repeated mark-read requests, and recipient-scoped read-all and counts. The Redis regressions verify that the in-app row survives both normal queue use and a connection stall.

| V8 metric | Covered / total | Coverage |
| --- | ---: | ---: |
| Lines | 1,620 / 2,020 | 80.19% |
| Branches | 832 / 1,153 | 72.15% |
| Functions | 467 / 574 | 81.35% |
| Statements | 1,686 / 2,110 | 79.90% |

The backend HTTP and worker tests use synthetic accounts and mock payments. Frontend UI integration, real email, and hosted migrations remain unverified for this change. [Local Swagger demo](../../README.md#in-app-notifications-swagger-demo)

## Submission verification

On 2026-12-06, the baseline at `77119de` and the hardening worktree were tested on Ubuntu 24.04.5 LTS (x86-64) with Node.js 24.22.1, npm 11.19.1, Vitest 4.1.12, PostgreSQL 16.15, and Redis 7.0.15. PostgreSQL and Redis listened on `127.0.0.1:55439` and `127.0.0.1:56379`. The two Redis cases and the performance smoke case were enabled for the baseline count. The concurrency row is a subset of the PostgreSQL total.

| Passing local cases | Baseline | Hardening |
| --- | ---: | ---: |
| Unit and offline source checks | 301 | 301 |
| Nest HTTP with doubles | 84 | 84 |
| Demo CLI and Apps Script tests | 22 | 22 |
| **Unit, offline, CLI, and HTTP total** | **407** | **407** |
| PostgreSQL Favorites | 4 | 4 |
| PostgreSQL Catalog Orders | 4 | 11 |
| PostgreSQL Custom Manufacturing | 0 | 6 |
| **Standard PostgreSQL E2E total** | **8** | **21** |
| PostgreSQL cases with concurrent requests | 1 | 8 |
| Redis notification E2E, including the stalled-connection case | 2 | 2 |
| Sequential Catalog performance smoke | 1 | 1 |

| Command | Local result |
| --- | --- |
| `npm ci --offline --no-audit --no-fund --cache /tmp/print-it-offline-cache` | Installed the updated lockfile from cached public tarballs after the network install stalled. npm reported two existing package deprecations. |
| `NODE_ENV=test npm test` | Passed, 407 tests in 42 files. |
| `NODE_ENV=test npm run test:cov` | Passed, 407 tests in 42 files. Wrote the four source coverage reports. |
| `PRINT_IT_E2E_PG_PORT=55439 npm run test:e2e` | Passed, 21 tests. Two Redis cases and one performance case skipped in this run. |
| `PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_E2E_REDIS_PORT=56379 npm run test:e2e` | Passed, 23 tests. One performance case skipped in this CI-equivalent run. |
| `PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_PERF_ORIGIN=http://127.0.0.1:55303 npm run test:e2e -- test/catalog-performance.e2e-spec.ts --silent=false --reporter=default` | Passed, one case. [Latency results](PERFORMANCE_OPTIMIZATION.md#local-performance-smoke-evidence) |
| `npx tsc --noEmit` | Passed. |
| `npm run build` | Passed. |
| `npm run lint` | Passed with 28 warnings, down from 37. |
| `git diff --check` | Passed. |

One earlier unit-suite attempt timed out in the Catalog seeder while several verification commands ran concurrently. The final unit and coverage runs completed in sequence with every case passing.

The earlier GitHub Actions run verified the `bf17eee` baseline after PR #27. The hardening branch results above are local. [Historical GitHub Actions run](https://github.com/amal795-max/print_it/actions/runs/47574523672) · [CI changes and audit results](CI_CD.md)

## Source coverage

The Vitest V8 configuration includes all production TypeScript under `src/`, including files the tests never import. The only explicit source exclusions are `src/**/*.spec.ts`, which contain test code, and `src/**/*.d.ts`, which contain declarations without runtime statements. The `src/` include keeps generated output, dependencies, and demo, integration, and test harness scripts outside the coverage scope. E2E runs use a separate config and do not contribute to these percentages. No thresholds are configured.

| Metric | Covered / total | Coverage |
| --- | ---: | ---: |
| Lines | 1,575 / 1,970 | 79.94% |
| Branches | 818 / 1,136 | 72.00% |
| Functions | 449 / 553 | 81.19% |
| Statements | 1,641 / 2,059 | 79.69% |

The 126 source files include 19 files with executable lines and zero lines covered. The reports are `coverage/coverage.txt`, `coverage/index.html`, `coverage/coverage-summary.json`, and `coverage/lcov.info`. Open the HTML report locally after running `npm run test:cov`. On GitHub Actions these files are packaged as the `backend-coverage` artifact.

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

The suite starts a separate process from the built worker entry point. It verifies that shipment creates one durable outbox event and that concurrent relay passes recover an expired claim using the same BullMQ job ID. A brief table lock forces a lookup timeout, followed by a BullMQ retry and dry-run completion. It also checks that a stalled Redis socket leaves the HTTP shipment and inbox row committed while the outbox retains the event for retry.

The worker receives `SIGTERM` and must exit with status 0. The suite closes its queue and PostgreSQL connections and the stalled TCP listener during teardown. The local verification stops both disposable services, and GitHub Actions removes its service containers when the job ends. [Manual demo](../../README.md#optional-local-order-notification-demo)

## Manual OTP delivery

The project handoff records delivery of a real verification email via Apps Script on Render and a separate local SMTP delivery check. The automated provider tests use controlled responses. [Mail setup](../../integrations/apps-script/README.md)

## Verification limits

The PostgreSQL E2E suites seed verification status and simulate payments. The Redis integration verifies the notification queue in dry-run mode. The account suite verifies Redis-backed sessions locally. Real email delivery, payment providers, hosted Catalog media, browser behavior, and hosted infrastructure are outside the automated evidence. The Catalog smoke measures sequential public listings on loopback.
