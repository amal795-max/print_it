# Testing

## Automated suite organization

Unit and HTTP tests live beside the implementation they exercise. The PostgreSQL E2E suite lives in `test/` and runs with a separate Vitest configuration.

| Test layer | Locations | Actual scope |
| --- | --- | --- |
| Unit/DTO/controller | `src/**/*.spec.ts` | DTO validation/transforms, controller delegation, guards, authentication/OTP, money and workflow services |
| HTTP-oriented | `src/http.config.spec.ts` and feature HTTP specs | Nest HTTP with Supertest and service or repository doubles. Covers session and CSRF behavior, role and ownership checks, structured validation, request flows, and served Swagger. Favorites HTTP tests also compare the live Swagger document with the checked-in JSON. |
| Storage | `src/custom-requests/attachment-storage.spec.ts`, `src/product-images/product-image.storage.spec.ts` | Temporary files, path and symlink rejection, and attachment length checks. |
| Database-related/offline | `src/users/user.entity.spec.ts`, `src/database/*.spec.ts`, service specs | TypeORM metadata, generated SQL, ordered migration SQL, constraints/relations, transaction and locking behavior through mocks/offline data sources |
| PostgreSQL E2E | `test/favorites.e2e-spec.ts` via `vitest.config.e2e.ts` | Applies the TypeORM migrations to an empty database, starts the full Nest application, and exercises authenticated Favorites requests and database persistence. |

## PostgreSQL E2E

Start a fresh local PostgreSQL 16 container using the same test-only credentials as CI. Wait until `pg_isready` succeeds before running the suite.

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

The suite requires an explicit loopback port and the test bootstrap database. It generates a uniquely named database from an empty template, applies migrations through TypeORM, and drops only the database it created. Each test uses fresh fixture users and products. The E2E runner and Nest test startup skip environment files.

The suite exercises the real login flow with bcrypt and seeded user records, the application's cookie session middleware and CSRF guard, the Favorites service, and real TypeORM repositories. It uses the memory session store. Scenarios cover anonymous access, unverified login, session rotation and CSRF, invalid input, customer and administrator ownership isolation, concurrent and repeated PUTs, idempotent DELETEs, visibility changes, stable pagination, and public product response fields.

## Local verification commands

- `npm test` runs the unit and HTTP tests.
- `npm run lint`, `npx tsc --noEmit`, `npm run build`, and `git diff --check` cover code and build checks.
- API documentation changes require OpenAPI 3.0 validation of both YAML documents and the exported runtime JSON.

## Coverage limits

Earlier Catalog fixture checks exercised Product pagination and Variant concurrency against minimal tables. The current E2E suite covers Favorites with all application migrations. Redis, SMTP and OTP delivery, file delivery, browser behavior, production infrastructure, and performance remain outside this E2E suite.
