# Performance optimization

The local smoke test records end-to-end HTTP latency for public Category and Product listings on a seeded PostgreSQL database.

The admin analytics Redis cache and its before-and-after workload are documented separately. [Local analytics performance runbook](../analytics-performance.md)

## Local performance smoke evidence

Measured on the hardening worktree on 2026-12-06 using Node.js 24.22.1, npm 11.19.1, Vitest 4.1.12, and native PostgreSQL 16.15 on Ubuntu 24.04.5 LTS (x86-64, Intel Core i5-10300H). A disposable PostgreSQL cluster listened on `127.0.0.1:55439`. The test started the Nest HTTP stack on `127.0.0.1:55303` with in-memory sessions and a uniquely named database initialized by all nine TypeORM migrations.

| Public endpoint | Measured requests | Successes | Errors | p50 (ms) | p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `GET /api/v1/categories` | 30 | 30 | 0 | 1.98 | 2.82 |
| `GET /api/v1/products?page={page}&limit=20` | 30 | 30 | 0 | 8.12 | 12.72 |

The fixture contains 14 categories (12 active), 264 products (237 published), 528 variants, and 528 image metadata rows. Category returns the full active list. Product requests rotate through pages 1, 6, and 12, with 10 measurements per page and 20, 20, and 17 rows respectively. The test checks exact IDs and ordering, response shape, and the Product pagination total of `"237.00"`. Page 13 returns an empty list with the same total.

The run sent 67 requests in total, all successful. The table excludes three warmup requests for each endpoint and the one empty-page check. The workload uses one HTTP connection at a time with a two-second request deadline and no retries. Timing starts before the client sends the request and ends after it reads the full body, before JSON parsing and assertions. The report uses nearest-rank percentiles on successful samples. Transport failures, timeouts, unexpected status codes, and failed response checks count as errors.

### Reproduce

Install dependencies with `npm ci` and start the fresh PostgreSQL 16 service from the testing instructions. With port 55303 free, run the smoke test by itself. [PostgreSQL setup](TESTING.md#postgresql-e2e)

```bash
PRINT_IT_E2E_PG_PORT=55439 PRINT_IT_PERF_ORIGIN=http://127.0.0.1:55303 \
  npm run test:e2e -- test/catalog-performance.e2e-spec.ts --silent=false --reporter=default
```

The command prints a JSON summary. The runner binds its own app to the explicit IPv4 loopback origin and drops its database when done. It uses a direct HTTP client with a single connection. The run measures one warmed local fixture with both client and server on the same host. The standard GitHub Actions workflow skips this opt-in case. Search, media downloads, concurrent load and throughput, resource use, query plans, cold starts, and hosted latency remain unmeasured. [CI workflow and evidence](CI_CD.md)

## Implemented design choices

- Paginated public and Admin Product, Favorites, Custom Request, and Order lists bound response sizes. Product lists page the parent rows before loading variants and images. Public text search uses `ILIKE` against title and description.
- PostgreSQL indexes cover normalized user email, foreign-key lookup paths, review queues, order/customer/status ordering, quote expiry, payment history, and product-variant lookup.
- Service queries filter ownership in SQL rather than loading broad result sets and filtering in memory.
- Custom-request listing counts parent rows independently from the attachment join, avoiding an inflated one-to-many count.
- Selected secret/internal columns are excluded by default, and response queries select only required attachment/quote metadata where implemented.
- Attachment downloads stream from the selected backend after checking length against PostgreSQL. Upload validation is bounded to five files, 10 MiB each, and 40 million decoded pixels per image.
- Catalog uploads use temporary Multer disk staging and validate one file up to 10 MiB and 40 million decoded pixels. Catalog downloads stream through `/media/{key}` after checking publication state and the viewer's session.
- Transactions and pessimistic row locks serialize state changes for request review/resubmission, quote issuance/decision, and payments. Consistent variant ordering reduces deadlock risk during inventory deduction.
- Variant update and deletion serialize per Product through a row lock. A separate Product PATCH publication check can still race with a draft Variant mutation.
- Idempotency constraints prevent duplicate order/payment work; payment keys are stored as SHA-256 digests.
- Money arithmetic uses decimal strings and `BigInt` cents to preserve exact totals.
- Redis is the default server-side session store, allowing sessions to survive process-local memory boundaries. The memory store is explicitly development-only.

The smoke run measures the current listing implementation as a whole. The separate PostgreSQL race tests verify persisted correctness under overlapping operations. They collect no throughput or latency samples. [Concurrency and transaction tests](TESTING.md#postgresql-e2e)

## Optional local background queue

When enabled, the Admin fulfillment route makes a best-effort email enqueue attempt on a local Redis-backed BullMQ queue after the order update and in-app notification commit. The API waits up to one second for Redis to acknowledge the job. An enqueue failure is logged and the API still returns the successful order update. A crash between commit and enqueue can lose the email job.

A separate worker processes order-status notifications asynchronously and defaults to dry-run delivery. BullMQ allows up to three processing attempts for retryable failures, with exponential backoff of one second before the first retry and two seconds before the second. The local integration test used real Redis and a separate worker process, observing a delayed retry followed by dry-run completion. The listing benchmark did not measure queue latency or throughput. The queue is disabled by default, available only in local development and test, and disabled in production and on Render. [Local Redis verification](TESTING.md#optional-local-order-notification-demo)

## Local observability

Optional Prometheus metrics and the local Grafana dashboard show request rate, 5xx ratio, latency quantiles, process CPU and memory, and event-loop lag. Metric labels use registered route templates and a fixed value for unmatched requests. The earlier Catalog benchmark measured listing latency separately. Dashboard values will depend on demo traffic and the scrape interval. [Monitoring setup and verification](../monitoring/README.md)

## Known limitations

- Custom Request uploads are buffered by Multer before validation.
- Local mode stores files per instance. S3 mode shares media bytes across instances and adds a storage network request on downloads. Media responses use `private, no-store`. [Object storage design](../architecture/OBJECT_STORAGE.md)
- Category and Catalog reads use direct database queries. Catalog pages still load related variants and metadata for each product, and substring search has no measured query plan.
- The demo CLI runs one request at a time, spaces remote requests, and backs off on rate limits. Seeding time depends on API latency and the number of missing records.
- Render Free can spin down and lose locally uploaded files. Cold start and external Neon, Redis, and Apps Script calls can add latency. [Render Free limits](https://render.com/docs/free)
- Hosted production telemetry is not deployed. `@nestjs/observe` remains unused; local Prometheus metrics are opt-in and separate from that package.
- No health endpoint, read replica, connection-pool tuning record, or horizontal-scaling validation is present.

## Future improvements to measure first

Establish representative workloads and record p50/p95/p99 latency, error rate, throughput, database query plans, pool saturation, CPU, and memory. Include S3 upload and download latency, since the current benchmark measures listing endpoints. Then consider streaming upload validation, targeted read caching, query/index changes supported by `EXPLAIN (ANALYZE, BUFFERS)`, and multi-instance Redis/session tests. Each change should have before/after evidence and correctness regression coverage.
