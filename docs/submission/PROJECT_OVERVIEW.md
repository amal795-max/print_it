# Project overview

Print It is the NestJS and TypeScript backend for a 3D-printing and replacement-parts MVP. Customers can browse published products, save favorites, place catalog orders, or request a custom part and accept a quote. Administrators manage the product catalog, review custom requests, issue quotes, and advance order fulfillment.

## Implemented workflows

- **Accounts.** Registration creates an unverified `CUSTOMER`. OTP verification is atomic and single-use, and resend has cooldown and delivery-failure protection. Login requires verification, rotates the session, and requires a new CSRF token for subsequent writes. Verified accounts can update their own name or phone and change their password. Email reset uses a separate code, and each password write revokes all sessions for the account. [Account handoff](../api/FRONTEND_ACCOUNT_RECOVERY.md)
- **Catalog and Favorites.** Public users can read active categories, browse and search published products, and open their images. Verified customers and administrators can manage their own Favorites. Administrators create product drafts, manage variants and images, and publish through the Admin API. Draft media requires a verified administrator session.
- **Catalog checkout and orders.** A verified customer submits variant IDs, quantities, shipping address, and an idempotency key. The server validates availability, calculates SYP totals, and creates a `PENDING_PAYMENT` order with snapshots. Customers can read their own orders and cancel unpaid orders. Administrators can list orders, inspect detail, and advance eligible fulfillment states.
- **Custom manufacturing.** A customer submits preferences, measurements, and one to five private JPEG/PNG/WebP photos. An administrator can review, request more information, reject, or issue one quote per eligible request. The owner can preview fixed shipping and accept or decline the quote. Acceptance creates a `PENDING_PAYMENT` order and requires reconfirmation if the fee changed.
- **Demo payments.** Mock attempts are idempotent and require explicit development/test enablement. A successful attempt confirms an eligible order and deducts catalog inventory where relevant.
- **In-app notifications.** A successful Admin fulfillment advance writes a persistent Arabic notification for the order customer. The inbox supports paginated reads, unread counts, and single or bulk read updates. [API handoff](../api/API_HANDOFF.md#persistent-in-app-notifications)

The target defines product review APIs and Custom Request reorder, which remain pending. [Frontend compatibility](API_COMPATIBILITY.md)

## Runtime and deployment

One NestJS HTTP process hosts the modules and uses TypeORM with PostgreSQL, decimal SYP values, and schema synchronization disabled. Express serves cookie sessions and CORS. Global pipes and guards apply validation, throttling and session-bound CSRF. Route guards and services enforce role, ownership, and workflow state. Redis is the default session store. Local development can explicitly use memory sessions. [Architecture](SYSTEM_ARCHITECTURE.svg) · [Roles and permissions](ROLE_PERMISSION_DESIGN.svg)

Admin fulfillment updates and in-app notifications commit together in PostgreSQL. The optional local email producer attempts to enqueue after commit. A separate BullMQ worker processes email jobs asynchronously and defaults to dry-run delivery. The queue is disabled in production and on Render. The in-app API requires the notification migration and a verified session, and was verified locally through the backend. Frontend UI integration remains unverified. [In-app Swagger demo](../../README.md#in-app-notifications-swagger-demo) · [Local email queue demo](../../README.md#optional-local-order-notification-demo)

The documented demo uses Render Free for the backend, Neon PostgreSQL for relational data, and Redis for sessions. The Customer frontend and Admin Dashboard live in separate repositories and have independent releases. The backend configures one CORS origin through `FRONTEND_URL` and defaults to a strict session cookie, so browser origin and cookie behavior depend on the deployed routing. [Hosted API](https://print-it-g3bv.onrender.com/api/docs) · [Project repositories](../../README.md#project-repositories)

The project handoff reports that Google Apps Script delivered a real verification OTP on the hosted demo and that SMTP was verified locally. Apps Script uses HTTPS on Render. Local SMTP uses Nest Mailer/Nodemailer. The automated suite independently exercises provider and OTP behavior with controlled responses. [Testing evidence](TESTING.md) · [Mail setup and rollback](../../integrations/apps-script/README.md)

Catalog images and private request photos use separate local folders by default. Render can use two private Supabase buckets for persistence across restarts. The backend checks publication or ownership before streaming media. The operator CLI seeds Arabic Product copy and active variants using the ten provided WebP illustrations, and its explicit media repair handles seed-managed Catalog images. [Object storage design](../architecture/OBJECT_STORAGE.md) · [Demo runbook](../../demo/README.md)

## Notification roles and permissions

| Actor | Inbox access | Order status updates |
| --- | --- | --- |
| Anonymous or unverified | Access rejected | Access rejected |
| Verified Customer | List, count, and mark their own notifications as read | Existing customer cancellation rules |
| Verified Admin | List, count, and mark their own notifications as read | Advance eligible orders and generate the owning customer's notification |

Both inbox PATCH operations require the session-bound CSRF token. Another recipient's notification returns `404` even for an Admin. The Admin fulfillment route derives the recipient from the order. [Role and permission diagram](ROLE_PERMISSION_DESIGN.svg)

## Local setup

Install Node.js 22 and run `npm ci`. Configure the PostgreSQL connection, session secret, frontend origin, shipping fee, and mail provider privately. Start Redis with `docker compose up -d redis` or select `SESSION_STORE=memory` for isolated development. Use an approved PostgreSQL target with the schema applied before running `npm run start:dev`. The backend example uses port `3003`, leaving `3002` for the Customer frontend. [Backend setup](../../README.md#local-setup)
