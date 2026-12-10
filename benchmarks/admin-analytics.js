import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Rate } from 'k6/metrics';

const origin = __ENV.BENCH_ORIGIN || 'http://127.0.0.1:3003';
const originMatch = /^http:\/\/127\.0\.0\.1(?::([1-9]\d{0,4}))?$/.exec(origin);
if (!originMatch || Number(originMatch[1]) > 65535) {
  throw new Error('BENCH_ORIGIN must be an IPv4 loopback HTTP origin');
}
const mode = __ENV.BENCH_MODE || 'smoke';
if (mode !== 'smoke' && mode !== 'compare') {
  throw new Error('BENCH_MODE must be smoke or compare');
}
const to = __ENV.BENCH_TO;
if (!/^\d{4}-\d{2}-\d{2}$/.test(to || '')) {
  throw new Error(
    'Set BENCH_TO to the recorded seed date in YYYY-MM-DD format',
  );
}
const lastDay = new Date(to);
if (
  !Number.isFinite(lastDay.valueOf()) ||
  lastDay.toISOString().slice(0, 10) !== to ||
  to < '0002-01-01'
) {
  throw new Error(
    'BENCH_TO must be a valid calendar date in year 0002 or later',
  );
}

const sessionName = __ENV.BENCH_SESSION_NAME || 'sid';
if (!/^[\w.-]+$/.test(sessionName)) {
  throw new Error('BENCH_SESSION_NAME contains unsupported characters');
}

const base = `${origin}/api/v1`;
const overviewPath = '/admin/analytics/overview';
const requestOptions = { redirects: 0, timeout: '3s' };
const failure = new Rate('analytics_response_failed');
const batchSize = 4;
const warmUpSeconds = 24;
const measureSeconds = 120;
const batchIntervalSeconds = 4;
const mixedStart = warmUpSeconds + measureSeconds + batchIntervalSeconds;
const measuredBatches = measureSeconds / batchIntervalSeconds;
const measuredScenarios = mode === 'smoke' ? ['smoke'] : ['repeated', 'mixed'];

function phase(workload, start, duration) {
  return {
    executor: 'constant-arrival-rate',
    exec: workload,
    startTime: `${start}s`,
    duration: `${duration}s`,
    gracefulStop: '3s',
    rate: 1,
    timeUnit: `${batchIntervalSeconds}s`,
    preAllocatedVUs: 1,
    maxVUs: 1,
  };
}

export const options = {
  batch: batchSize,
  batchPerHost: batchSize,
  maxRedirects: 0,
  systemTags: ['scenario', 'method', 'name', 'status', 'check'],
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)'],
  scenarios:
    mode === 'smoke'
      ? {
          smoke: {
            executor: 'shared-iterations',
            exec: 'smoke',
            vus: 1,
            iterations: 1,
            maxDuration: '5s',
          },
        }
      : {
          repeated_warmup: phase('repeated', 0, warmUpSeconds),
          repeated: phase('repeated', warmUpSeconds, measureSeconds),
          mixed_warmup: phase('mixed', mixedStart, warmUpSeconds),
          mixed: phase('mixed', mixedStart + warmUpSeconds, measureSeconds),
        },
  thresholds: {
    analytics_response_failed: ['rate==0'],
    dropped_iterations: ['count==0'],
    ...Object.fromEntries(
      measuredScenarios.flatMap((scenario) => [
        [
          `http_reqs{scenario:${scenario}}`,
          [`count==${mode === 'smoke' ? 1 : measuredBatches * batchSize}`],
        ],
        // Register the scenario-specific summary without imposing a latency target.
        [`http_req_duration{scenario:${scenario}}`, ['p(99)>=0']],
        [`analytics_response_failed{scenario:${scenario}}`, ['rate==0']],
      ]),
    ),
  },
};

function json(response) {
  try {
    return response.json();
  } catch {
    return null;
  }
}

export function setup() {
  if (exec.test.options.httpDebug) {
    throw new Error('Disable k6 HTTP debugging before using an admin session');
  }
  const supplied = __ENV.BENCH_SESSION_COOKIE;
  if (supplied) {
    const prefix = `${sessionName}=`;
    const cookie = supplied.slice(prefix.length);
    if (
      !supplied.startsWith(prefix) ||
      !/^[a-zA-Z0-9%._~+/=-]+$/.test(cookie)
    ) {
      throw new Error(
        'BENCH_SESSION_COOKIE must contain one session cookie as name=value',
      );
    }
    return { cookie };
  }

  const email = __ENV.BENCH_ADMIN_EMAIL;
  const password = __ENV.BENCH_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'Provide the benchmark admin credentials or an authorized local session privately',
    );
  }
  const csrf = http.get(`${base}/auth/csrf-token`, requestOptions);
  const token = json(csrf)?.csrfToken;
  if (csrf.status !== 200 || typeof token !== 'string') {
    throw new Error('Local CSRF bootstrap failed');
  }
  const login = http.post(
    `${base}/auth/login`,
    JSON.stringify({ email, password }),
    {
      ...requestOptions,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    },
  );
  const cookie = login.cookies[sessionName]?.[0]?.value;
  if (login.status !== 200 || !cookie) {
    throw new Error('Local login failed or issued no session cookie');
  }
  return { cookie };
}

function dateBefore(days) {
  return new Date(lastDay.valueOf() - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const wide = {
  from: dateBefore(359),
  to,
  groupBy: 'day',
  lowStockThreshold: 5,
};
const windows = [360, 180, 90, 30];

function overviewRequest(query, cookie) {
  const params = `from=${query.from}&to=${query.to}&groupBy=${query.groupBy}&lowStockThreshold=${query.lowStockThreshold}`;
  return {
    method: 'GET',
    url: `${base}${overviewPath}?${params}`,
    params: {
      ...requestOptions,
      tags: { name: overviewPath },
      cookies: { [sessionName]: { value: cookie, replace: true } },
    },
  };
}

const money = (value) =>
  typeof value === 'string' && /^-?\d+\.\d{2}$/.test(value);
const nullableMoney = (value) => value === null || money(value);
const count = (value) => Number.isInteger(value) && value >= 0;
const timestamp = (value) =>
  typeof value === 'string' &&
  value.endsWith('Z') &&
  Number.isFinite(Date.parse(value));

function validResult(body, query) {
  if (!body || body.currency !== 'SYP' || !timestamp(body.generatedAt))
    return false;
  const {
    range,
    overview,
    orders,
    payments,
    sales,
    costs,
    customRequests,
    timeSeries,
    topProducts,
    inventory,
  } = body;
  if (
    !range ||
    !overview ||
    !orders ||
    !payments ||
    !sales ||
    !costs ||
    !customRequests ||
    !inventory
  )
    return false;
  const expectedBucket = (date) =>
    query.groupBy === 'day' ? date : `${date.slice(0, 7)}-01`;
  return (
    Object.entries(query).every(([key, value]) => range[key] === value) &&
    range.timeZone === 'Asia/Damascus' &&
    timestamp(range.startUtc) &&
    timestamp(range.endUtcExclusive) &&
    count(overview.orderCount) &&
    count(orders.createdCount) &&
    (query !== wide || orders.createdCount > 0) &&
    money(orders.nonCancelledOrderValue) &&
    count(payments.paidOrderCount) &&
    money(payments.successfulPaymentAmount) &&
    nullableMoney(payments.averagePaidOrderValue) &&
    [
      sales.merchandiseSubtotal,
      sales.shippingFees,
      sales.catalogMerchandiseSales,
      sales.customMerchandiseSales,
      costs.knownEstimatedCosts,
    ].every(money) &&
    nullableMoney(costs.estimatedGrossProfit) &&
    count(customRequests.createdCount) &&
    Array.isArray(timeSeries) &&
    timeSeries[0]?.date === expectedBucket(query.from) &&
    timeSeries[timeSeries.length - 1]?.date === expectedBucket(query.to) &&
    timeSeries.every(
      (bucket) =>
        bucket &&
        count(bucket.orderCount) &&
        money(bucket.nonCancelledOrderValue) &&
        money(bucket.merchandiseSales) &&
        money(bucket.successfulMockPaymentAmount),
    ) &&
    Array.isArray(topProducts) &&
    topProducts.length <= 5 &&
    Array.isArray(inventory.lowStockDetails) &&
    inventory.lowStockDetails.length <= 20 &&
    count(inventory.lowStockCount)
  );
}

function validate(response, query) {
  const passed = check(response, {
    'analytics response status, private headers and payload are valid': (res) =>
      res.status === 200 &&
      res.headers['Cache-Control'] === 'private, no-store' &&
      res.headers['Content-Type']?.startsWith('application/json') &&
      validResult(json(res), query),
  });
  failure.add(!passed);
}

function batch(queries, cookie) {
  const responses = http.batch(
    queries.map((query) => overviewRequest(query, cookie)),
  );
  responses.forEach((response, index) => validate(response, queries[index]));
}

export function smoke({ cookie }) {
  const { url, params } = overviewRequest(wide, cookie);
  validate(http.get(url, params), wide);
}

export function repeated({ cookie }) {
  batch(Array(batchSize).fill(wide), cookie);
}

export function mixed({ cookie }) {
  // Repeat each set once, then rotate the windows, thresholds and grouping together.
  const set = Math.floor(exec.scenario.iterationInTest / 2);
  const queries = windows.map((days, index) => ({
    from: dateBefore(days - 1 + (index === 0 ? 0 : set % 7)),
    to: dateBefore(index === 0 ? 0 : set % 7),
    groupBy: (set + index) % 2 === 0 ? 'month' : 'day',
    lowStockThreshold: [0, 3, 5, 10][(set + index) % 4],
  }));
  batch(queries, cookie);
}

export function handleSummary(data) {
  const values = (name, scenario) =>
    data.metrics[`${name}{scenario:${scenario}}`]?.values;
  const results = Object.fromEntries(
    measuredScenarios.map((scenario) => {
      const requests = values('http_reqs', scenario)?.count ?? 0;
      const latency = values('http_req_duration', scenario);
      return [
        scenario,
        {
          requests,
          requestsPerSecond:
            mode === 'smoke' ? null : requests / measureSeconds,
          failureRate:
            values('analytics_response_failed', scenario)?.rate ?? null,
          p50Ms: latency?.['p(50)'] ?? null,
          p95Ms: latency?.['p(95)'] ?? null,
          p99Ms: latency?.['p(99)'] ?? null,
        },
      ];
    }),
  );
  const summary = `${JSON.stringify(
    {
      mode,
      to,
      results,
      droppedIterations: data.metrics.dropped_iterations?.values.count ?? 0,
      overallFailureRate:
        data.metrics.analytics_response_failed?.values.rate ?? null,
    },
    null,
    2,
  )}\n`;
  const output = { stdout: summary };
  if (__ENV.BENCH_SUMMARY_PATH) output[__ENV.BENCH_SUMMARY_PATH] = summary;
  return output;
}
