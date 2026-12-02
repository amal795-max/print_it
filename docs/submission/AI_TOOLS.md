# AI tools disclosure

## Tool used

OpenAI Codex was used as a repository assistant for the final backend submission. No other AI tool or usage statistic is claimed.

## How Codex was used

- **Code assistance:** inspected the application structure and made one narrowly scoped lint fix (`void bootstrap()`), plus the verification-only GitHub Actions workflow. It did not add backend features or modify migrations.
- **Debugging:** traced the initial HTTP-test failures to the execution sandbox’s denied loopback listener (`EPERM`), then reran the unchanged suite with local-listener permission and confirmed 259/259 passing tests.
- **Test work:** reviewed and classified existing unit, HTTP, storage, metadata/migration, and legacy e2e tests. No new test case was authored in this deliverable, so this document does not falsely attribute existing tests to Codex.
- **Documentation:** generated the submission Markdown, Swagger JSON export procedure, and SVG diagrams from controllers, services, guards, entities, migrations, configuration, contracts, and test evidence.
- **Review:** compared implemented routes with runtime and target OpenAPI documents, checked entity/migration registration, identified stale ERD prose, and separated verified results from live-infrastructure limitations.

## Human review and verification

Codex output is not treated as an authority by itself. A human reviewer should inspect diffs, confirm the route/permission diagrams against code, review the exported OpenAPI and ERD visually, and approve any future deployment or database operation. Automated checks validate syntax/build/tests but cannot verify production PostgreSQL, Redis, SMTP, storage, cookie topology, or operations.

No secrets, `.env` values, customer data, deployment credentials, external messages, commits, pushes, migrations, or deployments were supplied to or performed by the assistant for this task.
