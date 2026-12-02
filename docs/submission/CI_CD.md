# CI/CD

## Current pipeline

The repository previously had no GitHub Actions configuration. `.github/workflows/ci.yml` now runs on pushes and pull requests using Node.js 22 and the npm lockfile:

1. `npm ci`
2. `npm run lint`
3. `npm test`
4. `npx tsc --noEmit`
5. `npm run build`

Lint was included only after checking it. The single blocking issue was the intentionally unawaited Nest bootstrap promise; `void bootstrap()` fixes that without changing runtime behavior. Existing warnings are visible but do not fail the command.

The unit/HTTP suite uses test doubles and memory sessions and does not require CI service containers. The stale full-application e2e test is deliberately excluded; see [TESTING.md](TESTING.md).

## Build and release process

- Local and CI builds use `npm run build` (`nest build`) and produce ignored `dist/` output.
- Production start is `npm run start:prod`, which runs `node dist/main` after a successful build.
- Runtime configuration is injected through environment variables. Secrets must be held by the target environment, not committed.
- PostgreSQL migrations are operator-controlled. The workflow does not run them because no target database or approval is established.

## Deployment status

There is **no automatic deployment**. The workflow performs verification only; it has no cloud credentials, artifact publication, environment, approval gate, migration job, or deploy step. The `npm run deploy` package script is not evidence of an established deployment target and is not invoked.

Before adding deployment, a human must choose the hosting/database/Redis/SMTP/storage architecture, configure secrets and HTTPS/cookie behavior, add health/readiness checks and rollback procedures, replace local attachment storage, and validate migrations against a disposable environment.
