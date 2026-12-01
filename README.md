<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Seed local development accounts

The seed command creates one verified customer and one verified admin in an
already-initialized local PostgreSQL database. Add the following settings to
your private, gitignored `.env` file or supply them through your local
environment. Fill in the three blank password values before running the command.
Choose unique local account passwords with at least eight characters, including
uppercase, lowercase, a number, and a symbol, up to 72 UTF-8 bytes.

```dotenv
NODE_ENV=development
DB_HOST=127.0.0.1
DB_PORT=5432
DB_USERNAME=postgres
DB_NAME=print_it_dev
DB_PASSWORD=

DEV_SEED_CUSTOMER_FULL_NAME="Local Seed Customer"
DEV_SEED_CUSTOMER_EMAIL=seed.customer@example.test
DEV_SEED_CUSTOMER_PHONE=+12025550101
DEV_SEED_CUSTOMER_PASSWORD=

DEV_SEED_ADMIN_FULL_NAME="Local Seed Admin"
DEV_SEED_ADMIN_EMAIL=seed.admin@example.test
DEV_SEED_ADMIN_PHONE=+12025550102
DEV_SEED_ADMIN_PASSWORD=
```

Opt in for a single run from the project root.

```bash
PRINT_IT_DEV_SEED=1 npm run seed:dev
```

Use the local `print_it_dev` instance directly on `127.0.0.1` or `::1`.
Inherited environment variables take precedence over `.env`.
The seeder checks both `DB_NAME` and the connected server's
`current_database()` before accessing user accounts.
Rerunning with matching details and passwords skips those accounts. A
conflicting email or phone, or a mismatch in name, role, verification status,
or password, aborts the transaction without changing existing users.

## Order pricing configuration

Set the fixed fee for supported demo deliveries in the backend `.env`.
New demo prices use the new Syrian pound (SYP) and are represented as decimal
strings with two places.

```dotenv
SHIPPING_FEE_SYP=300.00
```

The demo fee is 300.00 new Syrian pounds, equivalent to 30,000.00 old Syrian
pounds for this demo. Delivery pricing has no shipping-provider integration.
Missing or invalid configuration prevents a preview or a new acceptance.
Review the denomination of historical sample prices before using them in a
new demo. The application performs no currency conversion.

Before confirming a quote, show the result of
`GET /api/v1/quotes/{id}/shipping-preview`. Acceptance requires the preview's
`shippingFee` as `expectedShippingFee` along with the shipping address. If the
server returns `409 SHIPPING_PRICE_CHANGED`, refresh the preview and ask the
customer to confirm again. The server calculates and saves the delivery fee
and final total on the order.

## Customer orders and demo payments

Verified customer sessions can read only their own orders:

- `GET /api/v1/orders?page=1&limit=20` returns `{ data, pagination }`.
- `GET /api/v1/orders/{id}` returns the order, item snapshots, review flags,
  decimal SYP amounts, and the saved shipping-address snapshot.
- `GET /api/v1/orders/{id}/payment-attempts` returns that order's mock attempts.

The payment flow is **MOCK/DEMO ONLY**. It makes no banking, Sham Cash, payment
provider, credential, or other external network call. The write route is disabled
by default and is available only when `NODE_ENV` is exactly `development` or
`test`. To opt in for a local or disposable test environment, set:

```dotenv
NODE_ENV=development
MOCK_PAYMENTS_ENABLED=true
```

After login, fetch a fresh CSRF token and submit it with the session cookie,
an 8–128 character `Idempotency-Key`, and one canonical scenario:

```http
POST /api/v1/orders/{id}/payment-attempts
X-CSRF-Token: <session-bound token>
Idempotency-Key: <one key per logical attempt>
Content-Type: application/json

{"testScenario":"SUCCESS"}
```

`SUCCESS` records a `SUCCEEDED` attempt and atomically moves an eligible order
from `PENDING_PAYMENT` to `CONFIRMED`. `FAILURE` records a `FAILED` attempt with
`SIMULATED_FAILURE` and leaves the order pending. Amount and `SYP` currency always
come from the persisted order; the request cannot supply a total. A replay with
the same key and body returns HTTP 200, while a new attempt returns HTTP 201.
Mock success does not start manufacturing or mark an order ready, shipped, or
delivered.

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. To connect it, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand: create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com), and set the pair as `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment the app runs in.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
