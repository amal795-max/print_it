# Performance optimization

No benchmark, load-test, latency percentile, throughput, memory, or production profiling result exists in this repository. Therefore this document makes no numeric performance claim.

## Implemented design choices

- Paginated custom-request and order listings bound response size and use deterministic indexed ordering.
- PostgreSQL indexes cover normalized user email, foreign-key lookup paths, review queues, order/customer/status ordering, quote expiry, payment history, and product-variant lookup.
- Service queries filter ownership in SQL rather than loading broad result sets and filtering in memory.
- Custom-request listing counts parent rows independently from the attachment join, avoiding an inflated one-to-many count.
- Selected secret/internal columns are excluded by default, and response queries select only required attachment/quote metadata where implemented.
- Attachment downloads stream from a file handle and verify file type/length rather than reading the whole download into memory. Upload validation is bounded to five files, 10 MiB each, and 40 million decoded pixels per image.
- Transactions and pessimistic row locks serialize state changes for request review/resubmission, quote issuance/decision, and payments. Consistent variant ordering reduces deadlock risk during inventory deduction.
- Idempotency constraints prevent duplicate order/payment work; payment keys are stored as SHA-256 digests.
- Money arithmetic uses decimal strings and `BigInt` cents in application code, avoiding floating-point correction work and accuracy loss.
- Redis is the default server-side session store, allowing sessions to survive process-local memory boundaries. The memory store is explicitly development-only.

These are correctness/scalability-oriented implementation choices. Their effect has not been measured in this project.

## Known limitations

- Uploads are buffered by Multer before validation, so accepted files still consume process memory during upload.
- Local filesystem attachment storage does not provide multi-instance sharing, CDN delivery, or independent scaling.
- No caching layer exists for category/catalog reads.
- No query-plan evidence or production telemetry is included. `@nestjs/observe` is installed but not active.
- No health endpoint, queue, background worker, read replica, connection-pool tuning record, or horizontal-scaling validation is present.

## Future improvements to measure first

Establish representative workloads and record p50/p95/p99 latency, error rate, throughput, database query plans, pool saturation, CPU, and memory. Then consider direct-to-object-storage uploads, an object-storage/CDN adapter, streaming upload validation, targeted read caching, query/index changes supported by `EXPLAIN (ANALYZE, BUFFERS)`, and multi-instance Redis/session tests. Each change should have before/after evidence and correctness regression coverage.
