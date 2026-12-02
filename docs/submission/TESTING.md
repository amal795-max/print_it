# Testing

## Automated suite organization

The default Vitest configuration discovers 26 `src/**/*.spec.ts` files. Tests remain beside the implementation they exercise, which keeps module ownership clear; the separate `test/` directory contains one legacy e2e file.

| Test layer | Locations | Actual scope |
| --- | --- | --- |
| Unit/DTO/controller | `src/**/*.spec.ts` | DTO validation/transforms, controller delegation, guards, authentication/OTP, money and workflow services |
| HTTP-oriented | `src/http.config.spec.ts`, `src/custom-requests/custom-requests.http.spec.ts`, `src/quotes/quotes.http.spec.ts`, `src/orders/orders-payments.http.spec.ts` | Nest HTTP stack through Supertest: cookies, session rotation, CSRF, CORS, throttling, roles, ownership responses, multipart uploads, runtime Swagger, concurrency behavior |
| Storage | `src/custom-requests/attachment-storage.spec.ts` | Temporary local files, permissions, opaque keys, traversal/symlink/length rejection |
| Database-related/offline | `src/users/user.entity.spec.ts`, `src/database/*.spec.ts`, service specs | TypeORM metadata, generated SQL, ordered migration SQL, constraints/relations, transaction and locking behavior through mocks/offline data sources |
| Legacy e2e | `test/app.e2e-spec.ts` via `vitest.config.e2e.ts` | Boots the full `AppModule` and expects `GET /` to return the removed Nest starter response |

## Commands and verified results

Results from 2026-12-02:

| Command | Result |
| --- | --- |
| `npm test` | **PASS** — 26 files, 259 tests |
| `npm run build` | **PASS** |
| `npx tsc --noEmit` | **PASS** |
| `npm run lint` | **PASS after one narrow fix** — `void bootstrap()` makes the intentional top-level promise handling explicit; warnings remain non-fatal |

The first sandboxed `npm test` attempt produced `listen EPERM` for four Supertest files because ephemeral loopback listeners were denied; 199 non-listener tests passed in that attempt. Re-running with local-listener permission produced the complete 259/259 pass above.

## What these results do not prove

- Repositories, data sources, mail delivery, Redis, and most transaction managers are mocked or offline in the default suite. Passing tests do **not** prove behavior against live PostgreSQL, Redis, or SMTP.
- Concurrency tests exercise application logic/harness serialization; they do not substitute for multi-connection PostgreSQL contention tests.
- No migration was applied and no local database data was accessed for this submission.
- `npm run test:e2e` was not run. It needs full `AppModule` infrastructure/configuration and still asserts the obsolete `GET /` starter endpoint, so it is not included in CI or presented as current coverage.
- There is no browser/frontend, production object storage, payment provider, load, soak, or benchmark test here.

## Recommended live verification before production

Use disposable infrastructure and add current end-to-end scenarios for migration-up on empty PostgreSQL, Redis session persistence/expiry, SMTP delivery failures/timeouts, concurrent quote/payment writes across real connections, attachment persistence, and process restart behavior. Replace the legacy root-route e2e test with implemented `/api/v1` flows before enabling it in CI.
