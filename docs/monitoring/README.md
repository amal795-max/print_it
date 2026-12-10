# Local monitoring

Amal added optional Prometheus metrics and a local Grafana dashboard on `feat/observability-monitoring`. The NestJS process serves `GET /metrics` when explicitly enabled in development or test. Prometheus scrapes it, and Grafana queries the provisioned Prometheus datasource. This is a separate demo stack. The application can start with monitoring off and needs neither monitoring service to run.

| Signal | Metrics |
| --- | --- |
| HTTP throughput and errors | `print_it_http_requests_total`, grouped by HTTP method, route template, and status code |
| HTTP latency | `print_it_http_request_duration_seconds` histogram for quantiles |
| Admin analytics latency | HTTP histogram filtered to the successful analytics overview route and `print_it_analytics_sql_duration_seconds` for the PostgreSQL call including pool wait |
| Admin analytics cache | `print_it_analytics_cache_total` with `outcome="hit"`, `"miss"`, or `"error"`. Grafana divides hits by hits plus misses |
| Node.js process | CPU seconds, resident memory, start time, and event-loop lag |
| BullMQ | Aggregate waiting, active, completed, failed, and delayed counts for the optional local email queue |

Matched HTTP routes use the registered Express template. Unmatched requests use the fixed `unmatched` label. The registry omits raw URLs, path parameters, request bodies, queries, headers, and user identifiers. Queue metrics contain only counts and connect only when the local BullMQ email option is enabled. Queue scrape failures leave previous gauge values. Prometheus and Grafana use separate local volumes.

## Local host and Compose setup

Use Node.js 22, a disposable local PostgreSQL database, and a working Docker Engine with Compose v2. Apply the existing backend migrations to the disposable database, configure the database and a fresh session secret privately, and use `SESSION_STORE=memory` for a demo without session Redis. Follow the backend setup for those variables. [Backend setup](../../README.md#local-setup)

From the project root on a trusted local network, prepare a random scrape token and a separate Grafana password. The scrape token file lives in an ignored directory with owner-only access on the host. Its file is readable by the unprivileged Prometheus process through a read-only container mount.

```bash
umask 077
mkdir -p monitoring/.secrets
chmod 700 monitoring/.secrets
export METRICS_TOKEN="$(openssl rand -hex 32)"
printf '%s' "$METRICS_TOKEN" > monitoring/.secrets/metrics-token
chmod 644 monitoring/.secrets/metrics-token
printf 'GF_SECURITY_ADMIN_USER=admin\nGF_SECURITY_ADMIN_PASSWORD=%s\n' \
  "$(openssl rand -hex 24)" > monitoring/.env.monitoring
export NODE_ENV=development METRICS_ENABLED=true SESSION_STORE=memory PORT=3003
npm run build
node dist/main.js
```

Keep the normal local `DB_*` and `SESSION_SECRET` settings in the backend process. The Compose setup resolves `host.docker.internal:3003`; on Linux it uses Docker's host gateway. The backend must be reachable from that bridge. Use the bearer token for the Docker scrape, since the bridge peer is outside loopback. For an HTTP-only local demo, unset `METRICS_TOKEN` and scrape from the same host. In that mode the guard checks the socket peer and permits only loopback.

In a second terminal, start the pinned images. Prometheus and Grafana publish their ports on loopback.

```bash
docker compose -f monitoring/docker-compose.monitoring.yml --env-file monitoring/.env.monitoring up -d
docker compose -f monitoring/docker-compose.monitoring.yml --env-file monitoring/.env.monitoring ps
```

1. Request `http://127.0.0.1:3003/api/v1/categories` several times to generate traffic. With the token enabled, `GET /metrics` requires `Authorization: Bearer <token>`.
2. Visit [Prometheus targets](http://127.0.0.1:9090/targets) and check that `print_it_backend` is **UP**. After two scrapes, try the queries below.
3. Sign in to [Grafana](http://127.0.0.1:3100) with the temporary admin credentials. Open **Print It → Print It — Local Overview**. Grafana provisions datasource UID `prometheus` against `http://prometheus:9090`.
4. Stop the stack after the demo.

```promql
up{job="print_it_backend"}
print_it_process_resident_memory_bytes
sum(rate(print_it_http_requests_total[1m]))
histogram_quantile(0.95, sum(rate(print_it_http_request_duration_seconds_bucket[5m])) by (le))
```

The HTTP error-rate panel displays 0% when the backend is up and there is HTTP traffic with no 5xx samples. It has no value when the scrape target is down or there is no measured HTTP traffic in the window. Analytics cache error counts include failed Redis reads and writes. The hit ratio is undefined with zero successful lookups, including when caching is disabled. [Benchmark and dashboard walkthrough](../analytics-performance.md)

```bash
docker compose -f monitoring/docker-compose.monitoring.yml --env-file monitoring/.env.monitoring down
```

## Verification scope

On Node.js 22.23.5, the integration passed lint, TypeScript, build, and all 10 targeted monitoring tests. The compiled backend started in both monitoring modes against disposable PostgreSQL with memory sessions. Swagger matched the checked-in export. Disabled `/metrics` returned `404`. In bearer mode, missing and invalid tokens returned `401`, and the valid token returned Prometheus text with HTTP counters, latency, CPU, memory, and event-loop metrics. Synthetic path and query values stayed out of labels.

Docker Compose v2 accepted the configuration, and `promtool` validated the scrape configuration and credential file during the original verification. The developer has since confirmed live local scrapes and backend metrics in Grafana. The analytics dashboard queries passed Prometheus evaluation with fixture data. The updated panel layout can be reviewed during the paired benchmark. [Baseline testing evidence](../submission/TESTING.md) · [Performance](../submission/PERFORMANCE_OPTIMIZATION.md)

Monitoring is disabled by default and unavailable in production or on Render. The setup instruments behavior during the local demo. The earlier Catalog latency benchmark is a separate measurement.
