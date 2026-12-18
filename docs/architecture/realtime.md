# Custom request chat and realtime

The `custom_request_messages` table is added by migration `1795824010000`. It stores one text message per row with the request ID, sender ID and role, client message UUID, and timestamp. The unique key is scoped to the request and sender. Message writes lock the request row so rejection and concurrent retries are serialized. Chat routes work independently with realtime disabled. [REST contract](../api/API_HANDOFF.md#custom-request-review-and-chat)

## Local setup

Use the existing PostgreSQL and session configuration in `.env.example`. Apply the migrations to the intended local database with `npm run migration:run`, then start with `npm run start:dev`. `SESSION_STORE=memory` works locally. Redis is the default store and is shared by HTTP and Socket.IO when configured.

Set `REALTIME_ENABLED=true` (or `1`) to attach Socket.IO to the same API server on `/socket.io` and namespace `/`. The feature defaults to off. `REALTIME_ALLOWED_ORIGINS` accepts exact, comma-separated HTTP(S) origins without trailing slashes. It defaults to `FRONTEND_URL`, with `http://localhost:3001` as the local fallback. WebSocket connections and other polling requests require an allowed `Origin` header. Use the same browser session and `withCredentials: true`. The current SameSite and Secure cookie behavior applies.

A polling GET without `Origin` requires `Sec-Fetch-Site: same-origin` and an HTTP(S) `Referer` whose origin is on the exact allowlist. The browser evaluates same-origin against the frontend URL before a static-site rewrite forwards the request. The check ignores `Host` and forwarded host headers. Rewrites need to preserve the browser's `Origin`, `Referer`, and `Sec-Fetch-Site` headers when present. The handshake also requires a valid signed session cookie.

## Client events

| Server event | Payload | Recipients |
| --- | --- | --- |
| `notifications.changed` | None | Inbox owner |
| `chat.changed` | `{ "customRequestId": "<uuid>" }` | Request owner and verified admins |

Events are best-effort refresh signals sent after a committed insert or inbox read-state change. A signal can be dropped if the transport is busy. Fetch current data through REST on connect, reconnect, and on the relevant event. Keep REST polling available to recover missed signals. Send messages and mark notifications read through REST with CSRF. Room membership is assigned by the server.

Before delivery, the server reads the current session and account, and disconnects on an invalid session, a changed role, or a store lookup failure. Idle sockets are checked every 15 seconds. Socket handshakes and checks leave session expiry untouched. If a session is ended, sign in through HTTP before reconnecting.

Realtime fan-out is local to one API instance. Before enabling it on a target deployment, verify the proxy forwards `/socket.io` for both transports, the browser sends its cookie, and only the configured frontend origins connect.
