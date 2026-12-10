# Local database seeding

Run the seeder from the repository root with the app stopped. Use a migrated PostgreSQL primary on Linux, reachable directly via `127.0.0.1`, `::1`, or a native Unix socket directory. The CLI checks the database name, login, connection, and local PostgreSQL backend process. Run it in the server’s PID namespace with PostgreSQL process titles enabled. A connection through a Docker port forward, SSH tunnel, or external database is outside this setup. Use `NODE_ENV=development` and local storage on a supported Linux filesystem. Render environments and remote storage are rejected.

## Demo database

Use your existing local `DB_USERNAME`, `DB_PASSWORD`, and `DB_PORT` settings. Set `DEV_SEED_CUSTOMER_EMAIL` and `DEV_SEED_ADMIN_EMAIL` in the shell or your private `.env`. Existing verified accounts with the expected roles are reused without updating their credentials or profiles. If an account is missing, provide its `DEV_SEED_CUSTOMER_*` or `DEV_SEED_ADMIN_*` `FULL_NAME`, `PHONE`, and `PASSWORD` values privately, using the same validation as `seed:dev`. Synthetic accounts use non-deliverable emails and a randomly generated password that is discarded. Sign in with the configured demo customer to see representative orders, requests, messages, favorites, and notifications.

```bash
export NODE_ENV=development STORAGE_DRIVER=local DB_HOST=127.0.0.1
export DB_NAME=print_it_dev
npm run build
npm run seed:db:demo -- --dry-run
npm run seed:db:demo -- --apply --confirm-db print_it_dev
```

The preview checks the connected target and schema and prints planned counts. The apply uses bounded writes in a single transaction, verifies the inserted rows and workflow relationships, and reports record counts, elapsed time, and available media. Historical demo records can predate an existing demo account’s registration date. Catalog V2 fixtures use separate identities from the API-based seeders so both catalogs can coexist.

The demo loads 162 `IN_STOCK` variants across 100 Catalog V2 products. Catalog V2 also defines 38 deferred `MADE_TO_ORDER` variants. The current catalog API supports `IN_STOCK` variants, and accepted custom quotes provide the demo’s `MADE_TO_ORDER` order items. A database seeded with the earlier pre-release 200-variant recipe requires a fresh local database for this recipe.

The app serves media from `.product-image-uploads` and `.custom-request-uploads` in its working directory. Start the app from the same directory with `STORAGE_DRIVER=local`. Applying the same configuration verifies the existing dataset, leaves its rows intact, and restores missing seed media. Changes to the seed, counts, demo customer identity, shipping fee, or seeded rows cause apply to refuse. The original seed date is retained on rerun. If a failed apply leaves complete media files, the next apply can reuse them after byte verification. A conflicting file is never replaced.

## Performance database

Create a separate local database using your PostgreSQL role and its usual authentication. The migration command below targets only the new benchmark database. Set both demo accounts’ `EMAIL`, `FULL_NAME`, `PHONE`, and `PASSWORD` values privately before the first apply. Keep the application pointed at the benchmark database while measuring it.

```bash
export NODE_ENV=development STORAGE_DRIVER=local DB_HOST=127.0.0.1
export DB_NAME=print_it_bench_local
createdb --host="$DB_HOST" --port="${DB_PORT:-5432}" --username="$DB_USERNAME" "$DB_NAME"
npm run migration:run
npm run build
npm run seed:db:bench -- --customers 5000 --products 500 --orders 20000 --requests 2000 --dry-run
npm run seed:db:bench -- --customers 5000 --products 500 --orders 20000 --requests 2000 --apply --confirm-db print_it_bench_local
```

| Profile | Synthetic customers | Products | Catalog orders | Custom requests |
| --- | ---: | ---: | ---: | ---: |
| `demo` | 24 | 100 | 84 | 40 |
| `small` | 100 | 100 | 500 | 120 |
| `medium` | 2,000 | 250 | 10,000 | 1,000 |
| `large` | 20,000 | 1,000 | 100,000 | 10,000 |
| `stress` | 100,000 | 5,000 | 1,000,000 | 50,000 |

Use `npm run seed:db -- --profile NAME` with the count overrides above, `--seed N` (default `42`), or `--batch-size N` (default `250`, range `1–1000`). Accepted quotes generate additional custom orders. The `large` and `stress` profiles, and any counts above `medium`, require a `print_it_bench` or `print_it_bench_*` database. A different dataset needs a fresh database. Use `npm run seed:db -- --help` for the CLI synopsis.
