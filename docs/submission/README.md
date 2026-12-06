# Print It — final backend submission

The 11 backend deliverables were reviewed against `master` at `bf17eee`, the baseline after PR #27. The successful GitHub Actions run covers backend verification and disposable PostgreSQL E2E. [GitHub Actions run 47574523672](https://github.com/amal795-max/print_it/actions/runs/47574523672)

The backend, Customer frontend, and Admin Dashboard have separate repositories and release lifecycles. The root README maps their responsibilities and local ports. [Project repositories](../../README.md#project-repositories)

## Deliverables

1. **Repository organization:** this index and the root [README](../../README.md) map source, contracts, architecture, tests, and operations without duplicating application code.
2. **System design:** [SYSTEM_ARCHITECTURE.svg](SYSTEM_ARCHITECTURE.svg) shows the hosted demo topology, local alternatives, and separate frontend repositories.
3. **Swagger:** [docs/api/swagger.json](../api/swagger.json) contains 52 implemented operations across 36 paths. [API_COMPATIBILITY.md](API_COMPATIBILITY.md) records frontend integration differences and pending target operations.
4. **Project overview:** [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).
5. **Database design:** [DATABASE_DESIGN.md](DATABASE_DESIGN.md) records the consistency review; [DATABASE_ERD.svg](DATABASE_ERD.svg) is the readable export.
6. **Testing:** [TESTING.md](TESTING.md) records local unit and HTTP results, Favorites, Orders, and Custom Manufacturing PostgreSQL E2E, Redis worker verification, and source coverage.
7. **CI/CD:** [CI_CD.md](CI_CD.md) and [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). GitHub Actions verifies the backend. Render hosts the demo.
8. **Project code:** backend modules live under [`src/`](../../src). The [demo runbook](../../demo/README.md) covers the operator CLI in [`demo/`](../../demo).
9. **Performance optimization:** [PERFORMANCE_OPTIMIZATION.md](PERFORMANCE_OPTIMIZATION.md) documents implemented choices, the measured local p50/p95 smoke results, measurement limits, and optional local observability (distinct from hosted monitoring).
10. **Role and permission design:** [ROLE_PERMISSION_DESIGN.svg](ROLE_PERMISSION_DESIGN.svg).
11. **AI tools:** [AI_TOOLS.md](AI_TOOLS.md).

## Source-of-truth order

- Implemented behavior: controllers, services, guards, entities, and migrations under `src/`, with tests under `src/` and `test/`.
- Implemented API documentation: root `swagger.yaml`, filtered at runtime by `src/http.config.ts`, and exported as `docs/api/swagger.json`.
- Agreed target API, including planned endpoints: `docs/api/openapi.yaml`.
- Database implementation: TypeORM entities plus the nine ordered migrations. Architecture review files provide design context but do not override migrations.

## Submission boundaries

- Public and Admin Catalog, Favorites, catalog checkout, customer cancellation, custom manufacturing through quote acceptance, and Admin order fulfillment are implemented. Reviews and custom reorder remain target work.
- The catalog and Favorites HTTP tests cover the served runtime Swagger. The Favorites test compares `/api/docs-json` with the checked-in export.
- Local hardening test counts, coverage, and loopback performance measurements are recorded alongside historical GitHub Actions evidence. The hosted handoff records manual OTP delivery, and hosted deployment and browser verification are separate from CI. [Testing](TESTING.md) · [Performance](PERFORMANCE_OPTIMIZATION.md) · [CI/CD](CI_CD.md)
- Admin order status notifications have an optional local BullMQ demonstration with a separate dry-run worker. [Demo instructions](../../README.md#optional-local-order-notification-demo) · [Local verification](TESTING.md#optional-local-order-notification-demo)
