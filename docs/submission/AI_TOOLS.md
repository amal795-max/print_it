# AI tools disclosure

## Tool used

OpenAI Codex was used as a repository assistant for the final backend submission. No other AI tool or usage statistic is claimed.

## How Codex was used

- **Code assistance:** helped prepare verification-only CI, repair test typing, restrict the CSRF override, and implement scoped Catalog fixes for media retrieval, validation, and publication rules.
- **Test work:** added targeted HTTP, storage, and service regression tests and verified the 310-test local suite. A disposable PostgreSQL fixture checked competing Variant mutations and order-reference behavior.
- **Documentation and review:** compared the canonical contract with runtime Swagger and source, captured the served Swagger JSON, and updated affected submission documents and diagrams. [Compatibility review](API_COMPATIBILITY.md) · [Testing evidence](TESTING.md)

## Human review and verification

Codex output is not treated as an authority by itself. A human reviewer should inspect diffs, confirm the route/permission diagrams against code, review the exported OpenAPI and ERD visually, and approve any future deployment or database operation. Automated checks validate syntax/build/tests but cannot verify production PostgreSQL, Redis, SMTP, storage, cookie topology, or operations.

No secrets, `.env` values, customer data, deployment credentials, external messages, commits, pushes, migrations, or deployments were supplied to or performed by the assistant for this task.
