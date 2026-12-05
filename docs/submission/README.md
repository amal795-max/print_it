# Print It — final backend submission

The 11 backend deliverables were reviewed on 2026-12-05 against `master` at `fae6f16`. This refresh also adds the authenticated demo catalog seeder and media repair runbook.

## Deliverables

1. **Repository organization:** this index and the root [README](../../README.md) map source, contracts, architecture, tests, and operations without duplicating application code.
2. **System design:** [SYSTEM_ARCHITECTURE.svg](SYSTEM_ARCHITECTURE.svg) shows the hosted demo topology, local alternatives, and separate frontend repositories.
3. **Swagger:** [docs/api/swagger.json](../api/swagger.json) contains 52 implemented operations across 36 paths. [API_COMPATIBILITY.md](API_COMPATIBILITY.md) records frontend integration differences and pending target operations.
4. **Project overview:** [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).
5. **Database design:** [DATABASE_DESIGN.md](DATABASE_DESIGN.md) records the consistency review; [DATABASE_ERD.svg](DATABASE_ERD.svg) is the readable export.
6. **Testing:** [TESTING.md](TESTING.md) records the local test run, the PostgreSQL E2E workflow and the evidence for OTP delivery.
7. **CI/CD:** [CI_CD.md](CI_CD.md) and [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). GitHub Actions verifies the backend. Render hosts the demo.
8. **Project code:** backend modules live under [`src/`](../../src). The [demo runbook](../../demo/README.md) covers the operator CLI in [`demo/`](../../demo).
9. **Performance optimization:** [PERFORMANCE_OPTIMIZATION.md](PERFORMANCE_OPTIMIZATION.md) documents implemented choices and their limits.
10. **Role and permission design:** [ROLE_PERMISSION_DESIGN.svg](ROLE_PERMISSION_DESIGN.svg).
11. **AI tools:** [AI_TOOLS.md](AI_TOOLS.md).

## Source-of-truth order

- Implemented behavior: controllers, services, guards, entities, migrations, and tests under `src/`.
- Implemented API documentation: root `swagger.yaml`, filtered at runtime by `src/http.config.ts`, and exported as `docs/api/swagger.json`.
- Agreed target API, including planned endpoints: `docs/api/openapi.yaml`.
- Database implementation: TypeORM entities plus the nine ordered migrations. Architecture review files provide design context but do not override migrations.

## Submission boundaries

- Public and Admin Catalog, Favorites, catalog checkout, customer cancellation, and Admin order fulfillment are implemented. Reviews and custom reorder remain target work.
- The catalog and Favorites HTTP tests cover the served runtime Swagger. The Favorites test compares `/api/docs-json` with the checked-in export.
- The local checks cover the submission changes. GitHub Actions records passing verification and PostgreSQL E2E jobs for the reviewed master commit. [Testing](TESTING.md) · [CI/CD](CI_CD.md)
