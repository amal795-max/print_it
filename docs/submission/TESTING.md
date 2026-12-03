# Testing

## Automated suite organization

The default Vitest run discovered 34 spec files. Tests live beside the implementation they exercise. The separate `test/` directory contains a legacy e2e file.

| Test layer | Locations | Actual scope |
| --- | --- | --- |
| Unit/DTO/controller | `src/**/*.spec.ts` | DTO validation/transforms, controller delegation, guards, authentication/OTP, money and workflow services |
| HTTP-oriented | `src/http.config.spec.ts`, `src/catalog/catalog.http.spec.ts`, `src/custom-requests/custom-requests.http.spec.ts`, `src/quotes/quotes.http.spec.ts`, `src/orders/orders-payments.http.spec.ts` | Nest HTTP with Supertest. Includes session rotation, CSRF environment scoping, CORS, role and ownership checks, Catalog list pagination and Category compatibility, image upload and retrieval, structured null validation, and served Swagger. |
| Storage | `src/custom-requests/attachment-storage.spec.ts`, `src/product-images/product-image.storage.spec.ts` | Temporary files, path and symlink rejection, and attachment length checks. |
| Database-related/offline | `src/users/user.entity.spec.ts`, `src/database/*.spec.ts`, service specs | TypeORM metadata, generated SQL, ordered migration SQL, constraints/relations, transaction and locking behavior through mocks/offline data sources |
| Legacy e2e | `test/app.e2e-spec.ts` via `vitest.config.e2e.ts` | Boots the full `AppModule` and expects `GET /` to return the removed Nest starter response |

## Commands and verified results

Local results after the Catalog compatibility fixes, recorded on 2026-12-03.

| Command | Result |
| --- | --- |
| `npm test` | **PASS** — 316 tests across 34 files |
| `npm run build` | **PASS** |
| `npx tsc --noEmit` | **PASS** |
| `npm run lint` | **PASS** with 32 existing warnings |
| `git diff --check` | **PASS** |
| OpenAPI 3.0 validation | **PASS** for both YAML files and the exported runtime JSON |

The Catalog service regressions cover draft creation, publication prerequisites, last-Variant conflicts, allowed draft mutations, and order-reference protection. A separate disposable PostgreSQL 16 check exercised concurrent deletes, concurrent deactivations, and a mixed pair against a minimal fixture schema. In each pair one operation succeeded and the other returned `409`, leaving one active Variant. The fixture also exercised the order-reference conflict and allowed draft deactivation. Application migrations were not run.

A disposable PostgreSQL 16 fixture also verified that each Product occupies one record per page even when it has multiple images and variants. It covered stable page order, child ordering, draft inclusion, and totals on pages beyond the results.

## What these results do not prove

- The default suite uses mocked or offline infrastructure. The separate PostgreSQL checks exercise Variant mutations and Product pagination against fixture tables. The full application with the migrated database, Redis, and SMTP remains unverified.
- A simultaneous Product publish can race with a draft Variant mutation because the Product PATCH prerequisite check does not acquire the Product row lock before reading the Variant state.
- `npm run test:e2e` was not run. It needs full `AppModule` infrastructure/configuration and still asserts the obsolete `GET /` starter endpoint, so it is not included in CI or presented as current coverage.
- There is no browser/frontend, production object storage, payment provider, load, soak, or benchmark test here.

## Recommended live verification before production

Use disposable infrastructure and add current end-to-end scenarios for migration-up on empty PostgreSQL, Redis session persistence/expiry, SMTP delivery failures/timeouts, concurrent quote/payment writes across real connections, attachment persistence, and process restart behavior. Replace the legacy root-route e2e test with implemented `/api/v1` flows before enabling it in CI.
