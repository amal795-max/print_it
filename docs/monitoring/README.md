# Print It — Observability handoff (Metrics + Prometheus + Grafana)

Branch: `feat/observability-monitoring`  
Audience: teammate with **Docker Desktop + WSL** working; author verified API metrics **without** Docker.

This stack is **local observability only**. It does **not** replace performance optimization, and it must stay **disabled on Render**.

---

## 1) What was implemented

| Piece | Location | Role |
| --- | --- | --- |
| Nest `MonitoringModule` | `src/monitoring/` | Optional Prometheus exposition |
| Metrics endpoint | `GET /metrics` (no `/api/v1` prefix) | Scrape target |
| Feature flag | `METRICS_ENABLED` (default **off**) | Safe for production/Render |
| Access control | `METRICS_TOKEN` bearer **or** loopback-only | Not public |
| HTTP metrics | `print_it_http_requests_total`, `print_it_http_request_duration_seconds` | Throughput, errors, p50/p95/p99 |
| Runtime metrics | CPU, RSS memory, event-loop lag, uptime (`print_it_*` defaults) | Process health |
| Optional BullMQ gauges | `print_it_bullmq_jobs_*` | Only if order-notification demo Redis is enabled |
| Compose stack | `monitoring/docker-compose.monitoring.yml` | Prometheus + Grafana |
| Dashboard | `monitoring/grafana/dashboards/print-it-overview.json` | Auto-provisioned UI |

**Public API contract unchanged.** No migrations. No frontend. No Render config changes.

---

## 2) Already verified (without Docker)

On the author’s machine:

1. Nest started with `METRICS_ENABLED=true` (token optional for browser loopback).
2. `GET http://127.0.0.1:3003/metrics` returned valid Prometheus text, including:
   - `print_it_process_cpu_*`
   - `print_it_process_resident_memory_bytes`
   - `print_it_nodejs_eventloop_lag_*`
   - `print_it_process_start_time_seconds`
   - `print_it_http_requests_total` (after hitting real routes)
3. Automated checks that passed on the branch:
   - `npm run build`
   - `npx vitest run src/monitoring` → 9/9
   - `npx vitest run src/http.config.spec.ts` → 20/20
   - `npm run lint` (exit 0)
   - `git diff --check`

**Conclusion for teammate:** Nest metrics path is healthy. Your job is to attach Prometheus/Grafana via Docker and confirm scrapes + dashboard panels.

---

## 3) Ports and URLs

| Service | URL | Notes |
| --- | --- | --- |
| Nest API | `http://127.0.0.1:3003` | Must listen on **3003** |
| Metrics | `http://127.0.0.1:3003/metrics` | Outside `/api/v1` |
| Prometheus UI | `http://127.0.0.1:9090` | Bound to loopback only |
| Grafana UI | `http://127.0.0.1:3100` | Bound to loopback only |

Compose uses `host.docker.internal:3003` so containers scrape the **host** Nest process (Windows/macOS/Linux with `extra_hosts: host-gateway`).

---

## 4) Environment variables

### Nest (repo root `.env` or shell)

| Variable | Required for demo? | Meaning |
| --- | --- | --- |
| `METRICS_ENABLED=true` | **Yes** | Turns monitoring on |
| `METRICS_TOKEN` | Recommended | If set → scrapers need `Authorization: Bearer …`. If empty → **loopback only** |
| `SESSION_STORE=memory` | Optional local | Avoids Redis for sessions |
| Usual `DB_*`, `SESSION_SECRET`, etc. | Yes for real API traffic | Metrics work even if some routes fail, but demo needs DB for catalog hits |

**Do not set `METRICS_ENABLED` on Render.**

### Grafana Compose (`monitoring/.env.monitoring`)

Copy from example (never commit the real file):

```bash
cp monitoring/.env.monitoring.example monitoring/.env.monitoring
```

Edit password:

```env
GF_SECURITY_ADMIN_USER=admin
GF_SECURITY_ADMIN_PASSWORD=pick-a-local-password
```

Anonymous Grafana login is **disabled**.

---

## 5) Teammate runbook (Docker)

### A. Prerequisites

- Docker Desktop **running** (Engine green)
- WSL2 installed on Windows (`wsl --install` + reboot if needed)
- `docker version` shows **Server** section
- This git branch checked out with Nest deps installed (`npm ci` or `npm install`)
- PostgreSQL available if you want real API traffic (or hit any local routes you already use)

### B. Start Nest with metrics (host, not in Compose)

PowerShell:

```powershell
cd <repo-root>
$env:METRICS_ENABLED='true'
# Easiest for first Grafana scrape: leave token empty (loopback + Docker via host gateway still needs care)
Remove-Item Env:METRICS_TOKEN -ErrorAction SilentlyContinue
$env:SESSION_STORE='memory'
npm run start:dev
```

Confirm:

```powershell
curl.exe -s http://127.0.0.1:3003/metrics | Select-String "print_it_http_requests_total|print_it_process_resident_memory"
```

Generate traffic:

```powershell
curl.exe -s http://127.0.0.1:3003/api/v1/categories
curl.exe -s http://127.0.0.1:3003/api/docs
```

Refresh `/metrics` — HTTP counters should increase.

#### If you prefer a token

```powershell
$env:METRICS_ENABLED='true'
$env:METRICS_TOKEN='local-dev-metrics-token'
npm run start:dev
```

Then edit `monitoring/prometheus/prometheus.yml` and **uncomment**:

```yaml
authorization:
  type: Bearer
  credentials: local-dev-metrics-token
```

Restart Prometheus after that change.

### C. Start Prometheus + Grafana

```powershell
cp monitoring/.env.monitoring.example monitoring/.env.monitoring
# set GF_SECURITY_ADMIN_PASSWORD

docker compose -f monitoring/docker-compose.monitoring.yml --env-file monitoring/.env.monitoring up -d
docker compose -f monitoring/docker-compose.monitoring.yml ps
```

Images (pinned):

- `prom/prometheus:v2.55.1`
- `grafana/grafana:11.3.1`

### D. Verify Prometheus scrape health

1. Open http://127.0.0.1:9090/targets  
2. Job `print_it_backend` must be **UP**  
3. Query → Graph:

```promql
print_it_process_resident_memory_bytes
sum(rate(print_it_http_requests_total[1m]))
histogram_quantile(0.95, sum(rate(print_it_http_request_duration_seconds_bucket[5m])) by (le))
```

If target is **DOWN**:

- Nest not on 3003, or `METRICS_ENABLED` off  
- Token mismatch (Prometheus auth vs Nest `METRICS_TOKEN`)  
- Docker cannot reach host (`host.docker.internal`)  
- Firewall blocking container → host

### E. Open Grafana dashboard

1. http://127.0.0.1:3100  
2. Login with `monitoring/.env.monitoring`  
3. Dashboards → folder **Print It** → **Print It — Local Overview**  
4. Panels expected: request rate, 5xx ratio, latency p50/p95/p99, CPU, memory, event-loop lag, optional BullMQ  

Datasource is auto-provisioned (`Prometheus` → `http://prometheus:9090`).

### F. Stop monitoring containers

```powershell
docker compose -f monitoring/docker-compose.monitoring.yml --env-file monitoring/.env.monitoring down
```

---

## 6) Health / correctness checklist

| Check | Expected |
| --- | --- |
| Default without env | `/metrics` → **404** (module off) |
| With `METRICS_ENABLED=true` | `/metrics` → **200** text/plain Prometheus |
| Labels | Only `method`, `route` (template), `status_code` |
| No secrets in labels | No emails, UUIDs of users/orders, tokens, query strings |
| Redis | Not required for metrics |
| API behavior | Unchanged when metrics off; when on, only adds instrumentation |
| Compose ports | Bound to `127.0.0.1` only |
| Render | Leave metrics disabled |

---

## 7) Important metric names

```text
print_it_http_requests_total
print_it_http_request_duration_seconds_bucket|_sum|_count
print_it_process_cpu_user_seconds_total
print_it_process_cpu_system_seconds_total
print_it_process_resident_memory_bytes
print_it_nodejs_eventloop_lag_seconds
print_it_process_start_time_seconds
print_it_bullmq_jobs_waiting|active|completed|failed|delayed   # optional
```

---

## 8) Demo script (2–3 minutes)

1. Show Nest log: metrics enabled / app on 3003.  
2. Browser or curl: `/metrics` before and after a few API calls — counters move.  
3. Prometheus **Targets = UP**.  
4. Grafana dashboard panels react after ~10–15s.  
5. Point out route templates (e.g. `/api/v1/products/:id`), not raw IDs.  
6. State clearly: local only; production/Render keeps `METRICS_ENABLED` off.

---

## 9) Limitations

- Author machine had no working Docker/WSL; Grafana UI was not run there.  
- Compose is separate from root `docker-compose.yml` (Redis only).  
- BullMQ panels stay ~0 unless the optional order-notification Redis demo is enabled.  
- Observability ≠ measured performance optimization (see `docs/submission/PERFORMANCE_OPTIMIZATION.md`).

---

## 10) Files to review on the branch

```text
src/monitoring/**
monitoring/docker-compose.monitoring.yml
monitoring/prometheus/prometheus.yml
monitoring/grafana/**
docs/monitoring/README.md          ← this handoff
.env.example                       ← METRICS_* comments
```
