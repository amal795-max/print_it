# Print It — final backend submission

This is the navigation entry point for the Demo Day backend package. The snapshot was reviewed on 2026-12-02 from branch `docs/backend-final-deliverables` at commit `1fb09dab09aec175f91c5dee20b5b0ec65ac9bae`, plus the uncommitted deliverables listed here.

## Deliverables

1. **Repository organization:** this index and the root [README](../../README.md) map source, contracts, architecture, tests, and operations without duplicating application code.
2. **System design:** [SYSTEM_ARCHITECTURE.svg](SYSTEM_ARCHITECTURE.svg) distinguishes implemented runtime integrations from development/demo-only infrastructure.
3. **Swagger:** [docs/api/swagger.json](../api/swagger.json) is the implemented runtime export derived from `swagger.yaml` using the same path allowlist as `src/http.config.ts`.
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

- No deployment, database migration, seed, external email, Redis, or payment-provider operation was performed.
- The repository has database entities for products, variants, images, favorites, reviews, and catalog-order support, but not all of those have controllers or public APIs.
- The runtime app could not be used as the Swagger export source without configured PostgreSQL, Redis, SMTP, and secrets. The fallback export from `swagger.yaml` is deterministic and uses the runtime allowlist.
- Existing untracked `.env_example` was not read, modified, or included. No `.env` values appear in these deliverables.
