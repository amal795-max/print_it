# CI/CD

## GitHub Actions

The workflow runs on pushes and pull requests. All jobs use Node.js 22. Application verification and E2E install locked dependencies with `npm ci`. [Backend CI workflow](../../.github/workflows/ci.yml)

- `verify` runs lint, the complete Vitest unit and HTTP suites with V8 coverage, TypeScript checking, and the Nest build. The `backend-coverage` artifact contains text, HTML, JSON summary, and LCOV reports, with no gating threshold. [Coverage scope and results](TESTING.md#source-coverage)
- `postgres-e2e` waits for disposable PostgreSQL 16 and Redis 7 services, builds the standalone notification worker, and passes both mapped ports to `npm run test:e2e`. The step requires a Redis port so an absent service configuration fails instead of silently skipping the notification suite. It runs Favorites, Catalog Orders, Custom Manufacturing, and Redis notification cases. The separate sequential Catalog smoke remains opt-in. The harness drops its test databases and the runner removes both service containers on teardown. [E2E scope and local results](TESTING.md#postgresql-e2e)
- `dependency-audit` reports results for the production and full dependency trees as separate steps. The commands retain npm's nonzero exit status for findings or registry failures. Each result appears in the job summary, and any unsuccessful audit emits a workflow warning. The reporting steps permit the existing build and test checks to remain independently usable while the advisory baseline is open.

Both jobs passed on `master` at `bf17eee` after PR #27 merged, including the migration and PostgreSQL E2E step. The PR records the local test counts and the separate loopback latency measurements. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672) · [Testing evidence](TESTING.md) · [Performance measurements](PERFORMANCE_OPTIMIZATION.md)

Backend CI also passed on PR #29 at `e959758`. Local verification recorded 407 passing unit and HTTP tests and eight passing standard PostgreSQL E2E cases. A separate local run passed all 11 E2E cases with the two Redis integration cases and the Catalog performance case enabled. The Redis demonstration exercised a real job with a separate worker, including a delayed retry and dry-run completion. [PR #29 GitHub Actions run](https://github.com/amal795-max/print_it/actions/runs/47580677946) · [Local Redis verification](TESTING.md#optional-local-order-notification-demo)

GitHub Actions run `47657837162` verified master commit `a70f6768afe8f8d3aac65c75ca43f2741077512b`. The verification job uploaded `backend-coverage`, the PostgreSQL and Redis E2E step passed, and the dependency audit reporting job completed. This run covers the persistent notifications baseline. The monitoring integration is verified separately on local services. [GitHub Actions run](https://github.com/amal795-max/print_it/actions/runs/47657837162) · [Baseline test results](TESTING.md#persistent-notification-verification)

## Dependency audit

Run `npm run audit:production` for shipped dependencies and `npm run audit:dependencies` for the whole lockfile. Both commands query the npm advisory registry. Counts below are npm's affected-package totals, which include packages npm reports through a vulnerable dependency.

| Audit scope on 2026-12-06 | Baseline | Hardening |
| --- | --- | --- |
| Production tree | 3 moderate | 3 moderate |
| Full tree | 3 low, 4 moderate, 2 high | 2 low, 4 moderate, 2 high |

Both hardening commands exited 1 with findings. The registry reported zero critical findings. The Nest CLI alone uses an override from `minimatch` 11.0.9 to 11.0.10, removing the CLI finding and leaving the production dependency tree at its existing versions.

| Scope | Severity | Affected packages and installed versions |
| --- | --- | --- |
| Production | Moderate | `@nestjs-modules/mailer@4.0.0` → `glob@13.0.6` → `minimatch@10.2.6` |
| Development | Moderate | `@nestjs/mau@0.2.9` |
| Development | High | `undici@6.20.1`, `tmp@0.0.33` |
| Development | Low | `inquirer@8.2.6`, `external-editor@3.1.0` |

The current mailer pins `glob` 13.0.6, and the npm recommendation is a major mailer downgrade. The remaining development findings come through `@nestjs/mau`, which pins `undici` and depends on `inquirer`. The package downgrades and the out-of-range `tmp` upgrade require separate compatibility testing.

## Hosted demo and release

The documented hosted backend runs on Render Free with Neon PostgreSQL and Redis-backed sessions. It has its own release lifecycle alongside the Customer frontend and Admin Dashboard. GitHub Actions verifies the backend. Render configuration and deploy timing are managed outside this workflow. [Hosted API](https://print-it-g3bv.onrender.com/api/docs) · [Project repositories](../../README.md#project-repositories)

- `npm run build` produces ignored `dist/` output. `npm run start:prod` starts `node dist/main`.
- The notification queue is disabled in production and on Render. Production startup requires neither notification Redis connections nor the standalone worker. [Local notification demo](../../README.md#optional-local-order-notification-demo)
- Runtime secrets live in the target environment. Applying migrations to the hosted database is an operator-controlled step.
- Hosted OTP uses Google Apps Script over HTTPS. The project handoff records a manual check of real OTP delivery on Render and a separate local SMTP check. Hosted revision, browser workflows, and hosted performance remain unverified in this evidence. [Mail setup](../../integrations/apps-script/README.md)
- On Render Free, uploaded Catalog media and private photos live on the ephemeral filesystem. After the final deployment, preview and apply the authenticated Arabic Catalog seed when the demo needs data. After file loss, use the explicit `--repair-media` command for seed-managed Catalog images. Its scope excludes private photos. The operator runs these commands independently of build, startup, and deployment. [Demo runbook](../../demo/README.md) · [Render Free filesystem behavior](https://render.com/docs/free#local-files-lost-on-redeploy)

## Account lifecycle branch

The account E2E suite uses the disposable PostgreSQL and Redis service ports already configured in CI, with a controlled OTP mail provider. The feature requires migration `1795824007000-AddAccountRecovery.ts` and a fresh login for sessions issued by the previous backend. Publish the updated existing Apps Script deployment before a hosted recovery test. This branch was verified on local services. Follow the rollout order when a release is approved. [Configuration and release sequence](../api/FRONTEND_ACCOUNT_RECOVERY.md#deployment-and-configuration)
