# Print It — final backend submission

This index covers the Demo Day backend package reviewed on 2026-12-03 against `docs/backend-final-deliverables` at `55f6030640ea5404505b037350ecc4c6350d40b2` (PR #21).

## Deliverables

1. **Repository organization:** this index and the root [README](../../README.md) map source, contracts, architecture, tests, and operations without duplicating application code.
2. **System design:** [SYSTEM_ARCHITECTURE.svg](SYSTEM_ARCHITECTURE.svg) distinguishes implemented runtime integrations from development/demo-only infrastructure.
3. **Swagger:** [docs/api/swagger.json](../api/swagger.json) contains 42 implemented operations across 30 paths. [API_COMPATIBILITY.md](API_COMPATIBILITY.md) records Frontend differences and missing operations.
4. **Project overview:** [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).
5. **Database design:** [DATABASE_DESIGN.md](DATABASE_DESIGN.md) records the consistency review; [DATABASE_ERD.svg](DATABASE_ERD.svg) is the readable export.
6. **Testing:** [TESTING.md](TESTING.md) classifies the real unit, HTTP, metadata/migration, and legacy e2e coverage and records results.
7. **CI/CD:** [CI_CD.md](CI_CD.md) and [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). CI verifies; it does not deploy.
8. **Project code:** the navigable source remains under [`src/`](../../src), with dependencies and scripts in [`package.json`](../../package.json). No duplicate source tree was created.
9. **Performance optimization:** [PERFORMANCE_OPTIMIZATION.md](PERFORMANCE_OPTIMIZATION.md) separates implemented choices from unmeasured and future work.
10. **Role and permission design:** [ROLE_PERMISSION_DESIGN.svg](ROLE_PERMISSION_DESIGN.svg).
11. **AI tools:** [AI_TOOLS.md](AI_TOOLS.md).

## Source-of-truth order

- Implemented behavior: controllers, services, guards, entities, migrations, and tests under `src/`.
- Implemented API documentation: root `swagger.yaml`, filtered at runtime by `src/http.config.ts`, and exported as `docs/api/swagger.json`.
- Agreed target API, including planned endpoints: `docs/api/openapi.yaml`.
- Database implementation: TypeORM entities plus the nine ordered migrations. Architecture review files provide design context but do not override migrations.

## Submission boundaries

- Admin Catalog, catalog image retrieval, and Favorites are implemented. Public Product browsing, reviews, and additional order operations remain target work.
- The export was captured from `/api/docs-json` using the compiled `configureHttp` setup in an isolated Nest HTTP application. This serves the exact runtime Swagger source and path filter without booting the full infrastructure stack.
- The evidence covers local checks and a disposable PostgreSQL variant-lock test. Hosted CI for `55f6030`, deployment, and full live-infrastructure operation remain unverified. See [TESTING.md](TESTING.md) and [CI_CD.md](CI_CD.md).
