# AI tools disclosure

## Tool used

OpenAI Codex assisted with code, testing, and documentation. Amal used Cursor to implement the optional monitoring feature. The ten provided WebP assets are AI-generated family illustrations. The asset manifest records their intended demo use. [Asset manifest](../../demo/catalog-images-manifest.json)

## How Codex was used

- **Code assistance:** helped prepare verification-only CI, repair test typing, restrict the CSRF override, and implement scoped Catalog fixes for media retrieval, validation, and publication rules.
- **Final demo refresh:** implemented the standalone Catalog seeder and scoped media repair using the existing Admin API. Added DTO and HTTP-client tests covering dry-run, retry, resume, and verified image replacement.
- **Local order notifications.** Codex assisted with implementing and testing the notification producer, standalone BullMQ worker, and Redis integration. It also helped document local setup, dry-run delivery, verification evidence, and deployment limits. [Local Redis verification](TESTING.md#optional-local-order-notification-demo)
- **Persistent in-app notifications.** Codex implemented the PostgreSQL migration, transaction-bound order notification, Arabic copy, recipient inbox API, and tests. It ran the unit, HTTP, PostgreSQL, Redis, and migration checks on disposable loopback services and updated the Swagger, diagrams, and submission handoff. [Local notification verification](TESTING.md#persistent-notification-verification)
- **Monitoring integration.** Amal used Cursor to develop the Prometheus instrumentation and Grafana dashboard. Codex integrated her branch, reviewed metric labels and scrape access, and ran local regression checks. [Monitoring runbook](../monitoring/README.md)
- **Engineering hardening.** Codex added authenticated PostgreSQL race and rollback tests, extended coverage and the Redis CI job, reviewed npm audit findings, and ran local verification on disposable services. The tests use synthetic customers, demo payments, and a generated fixture PNG. [Measured results](TESTING.md#submission-verification) · [Audit evidence](CI_CD.md#dependency-audit)
- **Documentation and review:** audited all 11 deliverables against `master` at `bf17eee`, checked runtime Swagger and GitHub Actions evidence, and updated the handoff and local setup instructions. [Compatibility review](API_COMPATIBILITY.md) · [Testing evidence](TESTING.md)

## Human review and verification

The submission cites source, tests, the hosted CI run, and the project handoff for OTP delivery. Human review and operation of the hosted environment remain with the project team.

GitHub Actions run `47657837162` verified the persistent notification baseline with coverage upload and PostgreSQL and Redis E2E. The project handoff records the manual hosted OTP evidence. Local monitoring and performance verification are recorded separately. [Hosted baseline run](https://github.com/amal795-max/print_it/actions/runs/47657837162) · [Testing evidence](TESTING.md) · [Performance measurements](PERFORMANCE_OPTIMIZATION.md)
