# AI tools disclosure

## Tool used

OpenAI Codex assisted with code, testing, and documentation. The ten provided WebP assets are AI-generated family illustrations. The asset manifest records their intended demo use. [Asset manifest](../../demo/catalog-images-manifest.json)

## How Codex was used

- **Code assistance:** helped prepare verification-only CI, repair test typing, restrict the CSRF override, and implement scoped Catalog fixes for media retrieval, validation, and publication rules.
- **Final demo refresh:** implemented the standalone Catalog seeder and scoped media repair using the existing Admin API. Added DTO and HTTP-client tests covering dry-run, retry, resume, and verified image replacement.
- **Documentation and review:** reviewed all 11 deliverables against current master and cross-checked runtime Swagger and hosted CI evidence. Updated workflow, deployment, and permission descriptions. [Compatibility review](API_COMPATIBILITY.md) · [Testing evidence](TESTING.md)

## Human review and verification

The submission cites source, tests, the hosted CI run, and the project handoff for OTP delivery. Human review and operation of the hosted environment remain with the project team.

For this refresh, Codex used a checkout without private environment files and test fixtures for Catalog writes. The published CI evidence covers PostgreSQL migrations in the disposable test database.
