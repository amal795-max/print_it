# CI/CD

## GitHub Actions

The workflow runs on pushes and pull requests. Both jobs use Node.js 22 and install locked dependencies with `npm ci`. [Backend CI workflow](../../.github/workflows/ci.yml)

- `verify` runs lint, the Vitest unit and HTTP suites, TypeScript checking, and the Nest build.
- `postgres-e2e` waits for a PostgreSQL 16 service, passes its mapped loopback port to `npm run test:e2e`, and runs the Favorites and Catalog Orders E2E suites with real migrations and memory sessions. Each suite creates and drops a disposable database. The opt-in Catalog performance case is skipped in standard CI.

Both jobs passed on `master` at `bf17eee` after PR #27 merged, including the migration and PostgreSQL E2E step. The PR records the local test counts and the separate loopback latency measurements. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672) · [Testing evidence](TESTING.md) · [Performance measurements](PERFORMANCE_OPTIMIZATION.md)

## Hosted demo and release

The documented hosted backend runs on Render Free with Neon PostgreSQL and Redis-backed sessions. It has its own release lifecycle alongside the Customer frontend and Admin Dashboard. GitHub Actions verifies the backend. Render configuration and deploy timing are managed outside this workflow. [Hosted API](https://print-it-g3bv.onrender.com/api/docs) · [Project repositories](../../README.md#project-repositories)

- `npm run build` produces ignored `dist/` output. `npm run start:prod` starts `node dist/main`.
- Runtime secrets live in the target environment. Applying migrations to the hosted database is an operator-controlled step.
- Hosted OTP uses Google Apps Script over HTTPS. The project handoff records a manual check of real OTP delivery on Render and a separate local SMTP check. Hosted revision, browser workflows, and hosted performance remain unverified in this evidence. [Mail setup](../../integrations/apps-script/README.md)
- On Render Free, uploaded Catalog media and private photos live on the ephemeral filesystem. After the final deployment, preview and apply the authenticated Arabic Catalog seed when the demo needs data. After file loss, use the explicit `--repair-media` command for seed-managed Catalog images. Its scope excludes private photos. The operator runs these commands independently of build, startup, and deployment. [Demo runbook](../../demo/README.md) · [Render Free filesystem behavior](https://render.com/docs/free#local-files-lost-on-redeploy)
