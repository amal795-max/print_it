# CI/CD

## Current pipeline

The [GitHub Actions workflow](../../.github/workflows/ci.yml) runs both verification jobs on pushes and pull requests. Each job uses Node.js 22 and installs dependencies with `npm ci`.

- `verify` runs lint, the unit and HTTP tests, TypeScript checking, and the Nest build.
- `postgres-e2e` starts an isolated PostgreSQL 16 service and waits for it to respond over TCP. It passes the mapped port to `npm run test:e2e`. The suite creates an empty database, applies the real TypeORM migrations, runs the Favorites HTTP tests, and drops the database it created. [Testing](TESTING.md#postgresql-e2e)

The PostgreSQL service uses test-only credentials declared in the workflow. The E2E job uses the application's memory session store. Hosted execution of the new job is pending.

## Build and release process

- Local and CI builds use `npm run build` (`nest build`) and produce ignored `dist/` output.
- Production start is `npm run start:prod`, which runs `node dist/main` after a successful build.
- Runtime configuration is injected through environment variables. Secrets must be held by the target environment, not committed.
- The workflow applies PostgreSQL migrations to its disposable test database. Migrations on deployed databases remain operator-controlled.

## Deployment status

The workflow performs verification only. The project has no configured automatic deployment target.

Before adding deployment, a human must choose the hosting/database/Redis/SMTP/storage architecture, configure secrets and HTTPS/cookie behavior, add health/readiness checks and rollback procedures, replace local attachment storage, and validate migrations against a disposable environment.
