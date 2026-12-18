import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, RequestHandler, Response } from 'express';
import type { SessionData } from 'express-session';
import {
  ServerResponse,
  type IncomingMessage,
  type Server as HttpServer,
} from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { Server, type Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { SessionIdentityService } from '../authentication/session-identity.service.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { RealtimeEvents, type RealtimeChange } from './realtime-events.js';

const recheckIntervalMs = 15_000;
const authTimeoutMs = 2_000;
const adminRoom = 'role:admin';
const userRoom = (id: string) => `user:${id}`;

type ClientEvents = Record<never, never>;
interface ServerEvents {
  'notifications.changed': () => void;
  'chat.changed': (change: { customRequestId: string }) => void;
}
type SocketData = { user: Pick<SessionUser, 'id' | 'role'> };
type RealtimeIo = Server<ClientEvents, ServerEvents, ClientEvents, SocketData>;
type RealtimeSocket = Socket<
  ClientEvents,
  ServerEvents,
  ClientEvents,
  SocketData
>;

function isAllowedOrigin(
  request: IncomingMessage,
  origins: Set<string>,
  transport: string | null,
) {
  const { origin, referer } = request.headers;
  if (origin !== undefined) return origins.has(origin);

  // Fetch Metadata describes the browser-facing request even when a rewrite changes Host.
  if (
    transport !== 'polling' ||
    request.method !== 'GET' ||
    request.headers['sec-fetch-site'] !== 'same-origin' ||
    !referer
  )
    return false;
  const source = URL.parse(referer);
  return (
    source !== null &&
    origins.has(source.origin) &&
    (referer === source.origin || referer.startsWith(`${source.origin}/`))
  );
}

async function beforeTimeout<T>(work: Promise<T>): Promise<T | undefined> {
  const timer = new AbortController();
  try {
    return await Promise.race([
      work,
      delay(authTimeoutMs, undefined, { signal: timer.signal, ref: false }),
    ]);
  } finally {
    timer.abort();
  }
}

@Injectable()
export class RealtimeServer implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeServer.name);
  private io?: RealtimeIo;
  private timer?: NodeJS.Timeout;
  private checking = false;

  constructor(
    private readonly config: ConfigService,
    private readonly identities: SessionIdentityService,
    private readonly dataSource: DataSource,
    private readonly events: RealtimeEvents,
  ) {}

  attach(server: HttpServer, sessionMiddleware: RequestHandler) {
    if (
      !['true', '1'].includes(this.config.get<string>('REALTIME_ENABLED') ?? '')
    )
      return;
    const configured =
      this.config.get<string>('REALTIME_ALLOWED_ORIGINS') ??
      this.config.get<string>('FRONTEND_URL') ??
      'http://localhost:3001';
    const origins = new Set(
      configured.split(',').map((origin) => origin.trim()),
    );
    if (
      [...origins].some(
        (origin) =>
          !/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin,
      )
    ) {
      this.logger.warn(
        'Realtime is disabled because its origin allowlist is invalid',
      );
      return;
    }

    const io: RealtimeIo = new Server({
      path: '/socket.io',
      cors: {
        origin: [...origins],
        credentials: true,
        methods: ['GET', 'POST'],
      },
      serveClient: false,
      maxHttpBufferSize: 4096,
      connectTimeout: 5_000,
    });
    io.attach(server);
    this.io = io;
    io.engine.use(
      (
        incoming: IncomingMessage,
        _response: ServerResponse,
        next: (error?: Error) => void,
      ) => {
        const request = incoming as Request;
        const query = new URL(request.url ?? '/', 'http://localhost')
          .searchParams;
        if (!isAllowedOrigin(request, origins, query.get('transport'))) {
          next(new Error('Origin is not allowed'));
          return;
        }

        if (query.has('sid')) {
          next();
          return;
        }

        // Reuse signed-cookie parsing and lookup. Keep express-session's rolling
        // HTTP response hooks off Engine.IO responses so transport traffic cannot touch the store.
        void beforeTimeout(
          new Promise<boolean>((resolve, reject) => {
            const unusedResponse = new ServerResponse(request) as Response;
            sessionMiddleware(request, unusedResponse, (error?: unknown) => {
              if (error)
                reject(
                  error instanceof Error
                    ? error
                    : new Error('Session lookup failed'),
                );
              else resolve(true);
            });
          }),
        ).then(
          (loaded) => {
            if (!loaded || !request.session?.user) {
              next(new Error('Authentication required'));
              return;
            }
            next();
          },
          () => next(new Error('Session lookup failed')),
        );
      },
    );
    io.use((socket, next) => {
      const request = socket.request as Request;
      void this.resolve(request).then((user) => {
        if (!user) {
          next(new Error('Authentication required'));
          return;
        }
        const { id, role } = user;
        socket.data.user = { id, role };
        next();
      });
    });
    io.on('connection', (socket) => {
      const { id, role } = socket.data.user;
      void socket.join(userRoom(id));
      if (role === UserRole.ADMIN) void socket.join(adminRoom);
      socket.onAny(() => socket.disconnect(true));
    });

    this.dataSource.subscribers.push(this.events);
    this.events.enable((change) => this.deliver(io, change));
    this.timer = setInterval(() => void this.recheck(io), recheckIntervalMs);
    this.timer.unref();
  }

  private async resolve(request: Request) {
    if (!request.session?.user) return undefined;
    try {
      return await beforeTimeout(this.readCurrentIdentity(request));
    } catch {
      return undefined;
    }
  }

  private readSession(request: Request) {
    // Store.get does not roll the expiry or save a session.
    return new Promise<SessionData | null | undefined>((resolve, reject) =>
      request.sessionStore.get(request.sessionID, (error, value) => {
        if (error)
          reject(
            error instanceof Error ? error : new Error('Session lookup failed'),
          );
        else resolve(value);
      }),
    );
  }

  private async readCurrentIdentity(request: Request) {
    const session = await this.readSession(request);
    if (!session) return undefined;
    const user = await this.identities.resolveSession(session);
    if (
      !user?.isVerified ||
      (user.role !== UserRole.CUSTOMER && user.role !== UserRole.ADMIN)
    )
      return undefined;

    // Logout can destroy the session while the account lookup is in flight.
    const current = await this.readSession(request);
    const expires = current?.cookie.expires;
    if (
      current?.user?.id !== user.id ||
      current.credentialVersion !== session.credentialVersion ||
      !expires ||
      !(new Date(expires).getTime() > Date.now())
    )
      return undefined;
    return user;
  }

  private async authorize(socket: RealtimeSocket) {
    if (!socket.connected) return false;
    const current = await this.resolve(socket.request as Request);
    const { id, role } = socket.data.user;
    if (current?.id !== id || current.role !== role) {
      socket.disconnect(true);
      return false;
    }
    return socket.connected;
  }

  private async recheck(io: RealtimeIo) {
    if (this.checking) return;
    this.checking = true;
    try {
      await Promise.allSettled(
        [...io.sockets.sockets.values()].map((socket) =>
          this.authorize(socket),
        ),
      );
    } finally {
      this.checking = false;
    }
  }

  private async deliver(io: RealtimeIo, change: RealtimeChange) {
    let rooms: string[];
    if (change.event === 'notifications.changed') {
      rooms = [userRoom(change.recipientId)];
    } else {
      if (io.sockets.sockets.size === 0) return;
      const request = await this.dataSource
        .getRepository(CustomRequest)
        .findOne({
          select: { customerId: true },
          where: { id: change.customRequestId },
        });
      if (!request) return;
      rooms = [userRoom(request.customerId), adminRoom];
    }

    const { adapter, sockets } = io.sockets;
    const candidates = new Set(
      rooms.flatMap((room) => [...(adapter.rooms.get(room) ?? [])]),
    );
    await Promise.allSettled(
      [...candidates].map(async (id) => {
        const socket = sockets.get(id);
        if (!socket || !(await this.authorize(socket))) return;
        // An authorization check only covers the current delivery attempt.
        // Discard refresh hints if the transport cannot send them now.
        if (change.event === 'notifications.changed') {
          socket.volatile.emit('notifications.changed');
        } else {
          socket.volatile.emit('chat.changed', {
            customRequestId: change.customRequestId,
          });
        }
      }),
    );
  }

  onModuleDestroy() {
    if (!this.io) return;
    this.events.disable();
    const index = this.dataSource.subscribers.indexOf(this.events);
    if (index >= 0) this.dataSource.subscribers.splice(index, 1);
    clearInterval(this.timer);
    this.io.disconnectSockets(true);
    this.io.engine.close();
  }
}
