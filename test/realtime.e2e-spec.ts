import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import session from 'express-session';
import { createClient } from 'redis';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { SessionIdentityService } from '../src/authentication/session-identity.service.js';
import { CustomRequest } from '../src/custom-requests/custom-request.entity.js';
import { NotificationWriter } from '../src/notifications/notification-writer.js';
import { User } from '../src/users/user.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';

const origin = 'http://localhost:3001';
type Auth = Awaited<ReturnType<typeof createAuthFixtures>>;
type Actor = Awaited<ReturnType<Auth['signIn']>>;

function sessionId(cookie: string) {
  const signedValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  return signedValue.slice(2, signedValue.lastIndexOf('.'));
}

function disconnected(socket: Socket) {
  return new Promise<void>((resolve) =>
    socket.once('disconnect', () => resolve()),
  );
}

describe('Socket.IO realtime with migrated PostgreSQL', () => {
  let harness: ReturnType<typeof createPostgresHarness> | undefined;
  const sockets = new Set<Socket>();

  afterEach(async () => {
    for (const socket of sockets) socket.disconnect();
    sockets.clear();
    vi.restoreAllMocks();
    await harness?.stop();
  });

  async function start(
    options: Parameters<typeof createPostgresHarness>[0] = {},
  ) {
    harness = createPostgresHarness({ realtimeOrigin: origin, ...options });
    const app = await harness.start();
    const url = await app.getUrl();
    const dataSource = app.get(DataSource);
    const notifications = app.get(NotificationWriter);
    const identities = app.get(SessionIdentityService);
    const auth = await createAuthFixtures(app);

    function socketFor(
      actor?: Actor,
      source: string | null = origin,
      transport = 'websocket',
    ) {
      const socket = io(url, {
        path: '/socket.io',
        autoConnect: false,
        forceNew: true,
        reconnection: false,
        transports: [transport],
        timeout: 3_000,
        extraHeaders: {
          ...(actor ? { Cookie: actor.cookie } : {}),
          ...(source === null
            ? {
                Referer: `${origin}/requests`,
                'Sec-Fetch-Site': 'same-origin',
                'Sec-Fetch-Mode': 'websocket',
                'Sec-Fetch-Dest': 'empty',
              }
            : { Origin: source }),
        },
      });
      sockets.add(socket);
      return socket;
    }

    async function connect(socket: Socket) {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect_error', reject);
        socket.once('connect', resolve);
        socket.connect();
      });
      return socket;
    }

    async function rejectConnection(socket: Socket) {
      await expect(connect(socket)).rejects.toBeInstanceOf(Error);
      expect(socket.connected).toBe(false);
    }

    function requestFor(user: User) {
      return dataSource.getRepository(CustomRequest).save({
        customerId: user.id,
        type: 'FROM_IMAGE',
        title: 'Realtime fixture',
        description: 'Fixture',
        quantity: 1,
      });
    }

    function send(
      actor: Actor,
      request: CustomRequest,
      admin = false,
      clientMessageId = randomUUID(),
    ) {
      return actor.agent
        .post(
          `/api/v1/${admin ? 'admin/' : ''}custom-requests/${request.id}/messages`,
        )
        .set('X-CSRF-Token', actor.token)
        .send({ clientMessageId, text: 'Fixture message' });
    }

    function writeNotice(request: CustomRequest, reviewCycle: number) {
      return dataSource.transaction((manager) =>
        notifications.write(manager, {
          type: 'REQUEST_UNDER_REVIEW',
          recipientId: request.customerId,
          customRequestId: request.id,
          reviewCycle,
        }),
      );
    }

    return {
      auth,
      url,
      dataSource,
      notifications,
      identities,
      socketFor,
      connect,
      rejectConnection,
      requestFor,
      send,
      writeNotice,
    };
  }

  it('authenticates browser polling with and without a rewritten Host', async () => {
    const frontend = 'https://customer.example.test';
    const backendHost = 'backend.example.test';
    const frontendHost = new URL(frontend).host;
    const { auth, url } = await start({ realtimeOrigin: frontend });
    const actor = await auth.signIn(await auth.seedUser());
    const path = '/socket.io/?EIO=4&transport=polling';
    const browserHeaders = {
      Referer: `${frontend}/requests`,
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'empty',
    };

    // Model the upstream request from a rewrite that preserves browser headers.
    function poll(headers: Record<string, string> = {}) {
      return request(url)
        .get(path)
        .set({ Host: backendHost, Cookie: actor.cookie, ...headers });
    }

    for (const headers of [
      { ...browserHeaders, Origin: frontend },
      { ...browserHeaders, Host: frontendHost },
    ]) {
      const { text } = await poll(headers).expect(200);
      expect(text.startsWith('0{')).toBe(true);
    }

    const { text } = await poll(browserHeaders).expect(200);
    const opening = JSON.parse(text.slice(1)) as { sid: string };
    const sessionPath = `${path}&sid=${encodeURIComponent(opening.sid)}`;
    const upstream = {
      ...browserHeaders,
      Host: backendHost,
      Cookie: actor.cookie,
    };
    const rejected = { code: 3, message: 'Bad request' };
    await request(url)
      .post(sessionPath)
      .set(upstream)
      .type('text')
      .send('40')
      .expect(400, rejected);
    await request(url)
      .post(sessionPath)
      .set({ ...upstream, Origin: frontend })
      .type('text')
      .send('40')
      .expect(200, 'ok');
    const connected = await request(url)
      .get(sessionPath)
      .set(upstream)
      .expect(200);
    expect(connected.text.startsWith('40{')).toBe(true);

    await Promise.all([
      poll({ ...browserHeaders, Origin: 'null' }).expect(400, rejected),
      poll({ ...browserHeaders, Origin: `${frontend}.attacker.test` }).expect(
        400,
        rejected,
      ),
      poll({ ...browserHeaders, Cookie: '' }).expect(400, rejected),
      poll({ ...browserHeaders, Cookie: 'sid=s%3Ainvalid.signature' }).expect(
        400,
        rejected,
      ),
      poll({ 'Sec-Fetch-Site': 'same-origin' }).expect(400, rejected),
      poll({ Referer: browserHeaders.Referer }).expect(400, rejected),
      ...['same-site', 'cross-site', 'none'].map((site) =>
        poll({ ...browserHeaders, 'Sec-Fetch-Site': site }).expect(
          400,
          rejected,
        ),
      ),
      ...[
        'invalid referrer',
        `blob:${frontend}/id`,
        `${frontend}.attacker.test/`,
      ].map((referer) =>
        poll({ ...browserHeaders, Referer: referer }).expect(400, rejected),
      ),
      poll({
        ...browserHeaders,
        Referer: 'https://attacker.example.test/requests',
        'X-Forwarded-Host': 'attacker.example.test',
        Forwarded: 'host=attacker.example.test;proto=https',
      }).expect(400, rejected),
      poll({
        ...browserHeaders,
        'Sec-Fetch-Site': 'cross-site',
        'X-Forwarded-Host': frontendHost,
        Forwarded: `host=${frontendHost};proto=https`,
      }).expect(400, rejected),
    ]);
  }, 30_000);

  it('uses the cookie and exact origins, sends only committed changes to authorized rooms, and rejects client events', async () => {
    const {
      auth,
      dataSource,
      notifications,
      socketFor,
      connect,
      rejectConnection,
      requestFor,
      send,
      writeNotice,
    } = await start();
    const user = await auth.seedUser();
    const otherUser = await auth.seedUser();
    const adminUser = await auth.seedUser(UserRole.ADMIN);
    const [owner, other, admin] = await Promise.all([
      auth.signIn(user),
      auth.signIn(otherUser),
      auth.signIn(adminUser),
    ]);
    await Promise.all([
      rejectConnection(socketFor()),
      rejectConnection(socketFor(owner, 'http://localhost:3001.attacker.test')),
      rejectConnection(
        socketFor(owner, 'http://localhost:3001.attacker.test', 'polling'),
      ),
      rejectConnection(socketFor(owner, null)),
    ]);
    const [ownerSocket, otherSocket, adminSocket] = await Promise.all([
      connect(socketFor(owner)),
      connect(socketFor(other, origin, 'polling')),
      connect(socketFor(admin)),
    ]);
    const ownerChat = vi.fn();
    const otherEvents = vi.fn();
    const adminChat = vi.fn();
    const adminInbox = vi.fn();
    const ownerInbox = vi.fn();
    ownerSocket.on('chat.changed', ownerChat);
    ownerSocket.on('notifications.changed', ownerInbox);
    otherSocket.onAny(otherEvents);
    adminSocket.on('chat.changed', adminChat);
    adminSocket.on('notifications.changed', adminInbox);
    const request = await requestFor(user);
    const otherRequest = await requestFor(otherUser);

    const key = randomUUID();
    await send(owner, request, false, key).expect(201);
    await expect
      .poll(() => ownerChat.mock.calls)
      .toEqual([[{ customRequestId: request.id }]]);
    await expect
      .poll(() => adminChat.mock.calls)
      .toEqual([[{ customRequestId: request.id }]]);
    await send(owner, request, false, key).expect(201);
    await send(other, request).expect(404);
    await send(admin, otherRequest, true).expect(201);
    await expect
      .poll(() => otherEvents.mock.calls)
      .toEqual([['chat.changed', { customRequestId: otherRequest.id }]]);
    await expect
      .poll(() => adminChat.mock.calls)
      .toEqual([
        [{ customRequestId: request.id }],
        [{ customRequestId: otherRequest.id }],
      ]);
    expect(ownerChat.mock.calls).toEqual([[{ customRequestId: request.id }]]);
    expect(ownerInbox).not.toHaveBeenCalled();

    const notice = {
      type: 'REQUEST_UNDER_REVIEW',
      recipientId: user.id,
      customRequestId: request.id,
      reviewCycle: 1,
    } as const;
    await dataSource.transaction(async (manager) => {
      await expect(
        manager.transaction(async (nested) => {
          await notifications.write(nested, { ...notice, reviewCycle: 0 });
          throw new Error('Rolled back notification');
        }),
      ).rejects.toThrow('Rolled back notification');
      await manager.transaction((nested) =>
        notifications.write(nested, notice),
      );
      await delay(100);
      expect(ownerInbox).not.toHaveBeenCalled();
    });
    await expect.poll(() => ownerInbox.mock.calls).toEqual([[]]);
    await writeNotice(request, 1);
    const inbox = '/api/v1/notifications';
    const { body } = await owner.agent.get(`${inbox}?scope=all`).expect(200);
    expect(body.data).toHaveLength(1);
    const markRead = () =>
      owner.agent
        .patch(`${inbox}/${body.data[0].id}/read?scope=all`)
        .set('X-CSRF-Token', owner.token)
        .expect(200);
    await markRead();
    await expect.poll(() => ownerInbox.mock.calls).toEqual([[], []]);
    await markRead();
    await owner.agent
      .patch(`${inbox}/read-all?scope=all`)
      .set('X-CSRF-Token', owner.token)
      .expect(200, { updatedCount: 0 });
    await writeNotice(request, 2);
    await expect.poll(() => ownerInbox.mock.calls).toEqual([[], [], []]);
    await owner.agent
      .patch(`${inbox}/read-all?scope=all`)
      .set('X-CSRF-Token', owner.token)
      .expect(200, { updatedCount: 1 });
    await expect.poll(() => ownerInbox.mock.calls).toEqual([[], [], [], []]);
    expect(adminInbox).not.toHaveBeenCalled();
    expect(otherEvents).toHaveBeenCalledTimes(1);

    const left = disconnected(otherSocket);
    otherSocket.emit('join', `user:${user.id}`);
    await left;
    expect(otherEvents).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('checks logout, credential revocation, role and verification changes, and store read failures before delivery', async () => {
    const {
      auth,
      dataSource,
      socketFor,
      connect,
      rejectConnection,
      requestFor,
      send,
      writeNotice,
    } = await start();
    const user = await auth.seedUser();
    const owner = await auth.signIn(user);
    const peerSession = await auth.signIn(user);
    const initiatingSession = await auth.signIn(user);
    const adminUser = await auth.seedUser(UserRole.ADMIN);
    const admin = await auth.signIn(adminUser);
    const request = await requestFor(user);
    const [loggedOut, revoked, failed, demoted] = await Promise.all([
      connect(socketFor(owner)),
      connect(socketFor(peerSession)),
      connect(socketFor(initiatingSession)),
      connect(socketFor(admin)),
    ]);
    const [loggedOutEvents, revokedEvents, failedEvents, demotedEvents] = [
      loggedOut,
      revoked,
      failed,
      demoted,
    ].map((socket) => {
      const listener = vi.fn();
      socket.onAny(listener);
      return listener;
    });
    const logoutDisconnect = disconnected(loggedOut);
    await owner.agent
      .post('/api/v1/auth/logout')
      .set('X-CSRF-Token', owner.token)
      .expect(204);
    await writeNotice(request, 1);
    await logoutDisconnect;
    expect(loggedOutEvents).not.toHaveBeenCalled();
    await expect
      .poll(() => revokedEvents.mock.calls)
      .toEqual([['notifications.changed']]);
    await expect
      .poll(() => failedEvents.mock.calls)
      .toEqual([['notifications.changed']]);
    await rejectConnection(socketFor(owner));

    // oxlint-disable-next-line typescript/unbound-method -- The spy calls this with its current store.
    const originalGet = session.MemoryStore.prototype.get;
    const brokenSid = sessionId(initiatingSession.cookie);
    const getter = vi
      .spyOn(session.MemoryStore.prototype, 'get')
      .mockImplementation(function (this: session.MemoryStore, id, callback) {
        if (id === brokenSid) {
          callback(new Error('Fixture session store unavailable'));
          return;
        }
        originalGet.call(this, id, callback);
      });
    try {
      const storeFailure = disconnected(failed);
      await send(admin, request, true).expect(201);
      await storeFailure;
      await rejectConnection(socketFor(initiatingSession));
    } finally {
      getter.mockRestore();
    }
    expect(failedEvents.mock.calls).toEqual([['notifications.changed']]);
    await initiatingSession.agent
      .get(`/api/v1/custom-requests/${request.id}/messages`)
      .expect(200)
      .expect(({ body }) => expect(body.data).toHaveLength(1));
    await expect
      .poll(() => revokedEvents.mock.calls)
      .toEqual([
        ['notifications.changed'],
        ['chat.changed', { customRequestId: request.id }],
      ]);

    const demotion = disconnected(demoted);
    const other = await auth.seedUser();
    const otherActor = await auth.signIn(other);
    const otherRequest = await requestFor(other);
    await dataSource
      .getRepository(User)
      .update(adminUser.id, { role: UserRole.CUSTOMER });
    await send(otherActor, otherRequest).expect(201);
    await demotion;
    expect(demotedEvents.mock.calls).toEqual([
      ['chat.changed', { customRequestId: request.id }],
    ]);
    const unverified = await connect(socketFor(admin));
    const removedVerification = disconnected(unverified);
    await dataSource
      .getRepository(User)
      .update(adminUser.id, { isVerified: false });
    await writeNotice(await requestFor(adminUser), 1);
    await removedVerification;
    await rejectConnection(socketFor(admin));

    const passwordRevocation = disconnected(revoked);
    await initiatingSession.agent
      .post('/api/v1/auth/change-password')
      .set('X-CSRF-Token', initiatingSession.token)
      .send({
        currentPassword: auth.password,
        newPassword: `Revised-${randomUUID()}`,
      })
      .expect(200);
    await writeNotice(request, 2);
    await passwordRevocation;
    await rejectConnection(socketFor(peerSession));
    await peerSession.agent.get('/api/v1/auth/me').expect(401);
    expect(revokedEvents).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('drops delivery when logout completes during the account lookup', async () => {
    const { auth, identities, socketFor, connect, requestFor, writeNotice } =
      await start();
    const user = await auth.seedUser();
    const actor = await auth.signIn(user);
    const request = await requestFor(user);
    const socket = await connect(socketFor(actor));
    const inbox = vi.fn();
    socket.on('notifications.changed', inbox);

    let accountLookupStarted!: () => void;
    const lookupStarted = new Promise<void>((resolve) => {
      accountLookupStarted = resolve;
    });
    let finishLookup!: () => void;
    const lookupCanFinish = new Promise<void>((resolve) => {
      finishLookup = resolve;
    });
    const resolveSession = identities.resolveSession.bind(identities);
    vi.spyOn(identities, 'resolveSession').mockImplementationOnce(
      async (record) => {
        accountLookupStarted();
        await lookupCanFinish;
        return resolveSession(record);
      },
    );

    try {
      await writeNotice(request, 1);
      await lookupStarted;
      await actor.agent
        .post('/api/v1/auth/logout')
        .set('X-CSRF-Token', actor.token)
        .expect(204);
    } finally {
      finishLookup();
    }

    await expect
      .poll(() => ({
        connected: socket.connected,
        received: inbox.mock.calls.length,
      }))
      .toEqual({ connected: false, received: 0 });
  }, 20_000);

  const redisPort = Number(process.env.PRINT_IT_E2E_REDIS_PORT);
  it.skipIf(!redisPort)(
    'does not renew Redis-backed sessions through handshakes or delivery and excludes expired sessions',
    async () => {
      const {
        auth,
        socketFor,
        connect,
        rejectConnection,
        requestFor,
        writeNotice,
      } = await start({
        sessionRedisPort: redisPort,
        sessionMaxAgeMs: 3_000,
      });
      const user = await auth.seedUser();
      const request = await requestFor(user);
      const actor = await auth.signIn(user);
      const redis = createClient({
        socket: { host: '127.0.0.1', port: redisPort },
      });
      await redis.connect();
      try {
        const key = `sess:${sessionId(actor.cookie)}`;
        const expiresAt = await redis.pExpireTime(key);
        expect(expiresAt).toBeGreaterThan(Date.now());
        const socket = await connect(socketFor(actor, origin, 'polling'));
        const inbox = vi.fn();
        socket.on('notifications.changed', inbox);
        await writeNotice(request, 1);
        await expect.poll(() => inbox.mock.calls).toEqual([[]]);
        expect(await redis.pExpireTime(key)).toBe(expiresAt);
        await expect.poll(() => redis.exists(key), { timeout: 5_000 }).toBe(0);
        const expired = disconnected(socket);
        await writeNotice(request, 2);
        await expired;
        expect(inbox).toHaveBeenCalledTimes(1);
        await rejectConnection(socketFor(actor));
      } finally {
        redis.destroy();
      }
    },
    20_000,
  );
});
