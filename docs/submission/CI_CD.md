# CI/CD

## GitHub Actions

The workflow runs on pushes and pull requests. Both jobs use Node.js 22 and install locked dependencies with `npm ci`. [Backend CI workflow](../../.github/workflows/ci.yml)

- `verify` runs lint, the Vitest unit and HTTP suites, TypeScript checking, and the Nest build.
- `postgres-e2e` waits for a PostgreSQL 16 service, passes its mapped loopback port to `npm run test:e2e`, and runs the Favorites E2E suite with real migrations and memory sessions. The suite creates and drops its own disposable database.

Both jobs passed on `master` at `fae6f16`, including the migration and PostgreSQL E2E step. The submission refresh has local verification results recorded separately. [GitHub Actions run 47551430477](https://github.com/amal795-max/print_it/actions/runs/47551430477) · [Testing evidence](TESTING.md)

## Hosted demo and release

The hosted backend runs on Render Free with Neon PostgreSQL and Redis-backed sessions. The customer frontend and admin dashboard have separate repositories and release lifecycles. GitHub Actions verifies the backend. Render configuration and deploy timing are managed outside this workflow. [Hosted API](https://print-it-g3bv.onrender.com/api/docs) · [Customer frontend](https://github.com/160442/printit-project) · [Admin dashboard](https://github.com/160442/printit-dashboard)

- `npm run build` produces ignored `dist/` output. `npm run start:prod` starts `node dist/main`.
- Runtime secrets live in the target environment. Applying migrations to the hosted database is an operator-controlled step.
- Hosted OTP uses Google Apps Script over HTTPS. Local SMTP remains configurable. [Mail setup](../../integrations/apps-script/README.md)
- On Render Free, uploaded Catalog media and private photos live on the ephemeral filesystem. After the final deployment, preview and run the authenticated demo seeder when the demo needs data. After file loss, run the explicit media repair. These commands are separate from the build, startup, and deploy workflow. [Demo runbook](../../demo/README.md) · [Render Free filesystem behavior](https://render.com/docs/free#local-files-lost-on-redeploy)
