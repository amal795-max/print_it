import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { CustomRequestMessage } from '../src/custom-requests/custom-request-message.entity.js';
import { CustomRequest } from '../src/custom-requests/custom-request.entity.js';
import { CreateCustomRequestMessages1795824010000 } from '../src/database/migrations/1795824010000-CreateCustomRequestMessages.js';
import { Notification } from '../src/notifications/notification.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
  raceWhileLocked,
} from './support/postgres-harness.js';

describe('Custom request REST chat with realtime disabled', () => {
  const harness = createPostgresHarness();
  let database: DataSource;
  let auth: Awaited<ReturnType<typeof createAuthFixtures>>;

  beforeAll(async () => {
    const app = await harness.start();
    database = app.get(DataSource);
    auth = await createAuthFixtures(app);
  }, 30_000);

  afterAll(() => harness.stop());

  it('lists and posts with ownership, CSRF, explicit fields, deterministic pages and concurrent idempotency', async () => {
    const customer = await auth.seedUser();
    const administrator = await auth.seedUser(UserRole.ADMIN);
    const [owner, other, admin] = await Promise.all([
      auth.signIn(customer),
      auth.seedUser().then(auth.signIn),
      auth.signIn(administrator),
    ]);
    const requests = database.getRepository(CustomRequest);
    const request = await requests.save({
      customerId: customer.id,
      type: 'FROM_IMAGE',
      title: 'Fixture',
      description: 'Chat conversation fixture',
      quantity: 1,
      status: 'NEEDS_INFO',
      reviewNote: 'Please share more detail.',
    });
    const path = `/api/v1/custom-requests/${request.id}/messages`;
    const adminPath = `/api/v1/admin/custom-requests/${request.id}/messages`;
    const clientMessageId = randomUUID();
    const input = { clientMessageId, text: '  Dimensions are 22 mm. \n' };
    const send = () =>
      owner.agent.post(path).set('X-CSRF-Token', owner.token).send(input);

    await auth.client().get('/socket.io/?EIO=4&transport=polling').expect(404);
    await auth.client().get(path).expect(401);
    await other.agent.get(path).expect(404);
    await other.agent
      .post(path)
      .set('X-CSRF-Token', other.token)
      .send(input)
      .expect(404);
    await owner.agent.get(adminPath).expect(403);
    await owner.agent
      .post(adminPath)
      .set('X-CSRF-Token', owner.token)
      .send(input)
      .expect(403);
    await admin.agent.get(path).expect(403);
    await owner.agent.post(path).send(input).expect(403);
    await owner.agent.get(`${path}?page=1&page=2`).expect(400);
    await owner.agent.get(`${path}?limit=101`).expect(400);
    await owner.agent.get(path).expect(200, {
      data: [],
      pagination: { page: 1, limit: 20, total: 0 },
    });

    for (const body of [
      { ...input, senderRole: 'ADMIN' },
      { ...input, text: ' \t\n' },
      { ...input, text: 'x'.repeat(2001) },
      { ...input, text: '❤️'.repeat(1001) },
      { ...input, text: 'x\0y' },
      { ...input, text: 10 },
      { ...input, clientMessageId: 'invalid' },
    ]) {
      await owner.agent
        .post(path)
        .set('X-CSRF-Token', owner.token)
        .send(body)
        .expect(400);
    }
    await owner.agent
      .post(path)
      .set('X-CSRF-Token', owner.token)
      .type('form')
      .send(input)
      .expect(415);

    const [first, retry] = await raceWhileLocked(
      database,
      (runner) =>
        runner.query(
          'SELECT id FROM custom_requests WHERE id = $1 FOR UPDATE',
          [request.id],
        ),
      [send(), send()],
    );
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(first.body).toEqual({
      id: expect.any(String),
      customRequestId: request.id,
      senderId: customer.id,
      senderRole: 'CUSTOMER',
      clientMessageId,
      text: 'Dimensions are 22 mm.',
      createdAt: expect.any(String),
    });
    expect(retry.body).toEqual(first.body);
    await owner.agent
      .post(path)
      .set('X-CSRF-Token', owner.token)
      .send({
        clientMessageId: clientMessageId.toUpperCase(),
        text: 'Different content',
      })
      .expect(409)
      .expect(({ body }) =>
        expect(body.error.code).toBe('CLIENT_MESSAGE_ID_CONFLICT'),
      );
    const reply = await admin.agent
      .post(adminPath)
      .set('X-CSRF-Token', admin.token)
      .send({ clientMessageId, text: 'ش'.repeat(1999) + '😀' })
      .expect(201);
    expect(reply.body).toMatchObject({
      customRequestId: request.id,
      senderId: administrator.id,
      senderRole: 'ADMIN',
      clientMessageId,
    });
    expect(await requests.findOneByOrFail({ id: request.id })).toMatchObject({
      status: 'NEEDS_INFO',
      reviewCycle: 0,
      reviewNote: request.reviewNote,
      updatedAt: request.updatedAt,
    });
    expect(
      await database
        .getRepository(Notification)
        .countBy({ customRequestId: request.id }),
    ).toBe(0);

    // Force a timestamp tie to exercise the UUID tiebreaker across pages.
    const messages = database.getRepository(CustomRequestMessage);
    const createdAt = new Date();
    await messages.update({ customRequestId: request.id }, { createdAt });
    const expected = [first.body, reply.body].sort((a, b) =>
      b.id.localeCompare(a.id),
    );
    for (const [index, item] of expected.entries()) {
      await (index === 0 ? owner.agent : admin.agent)
        .get(`${index === 0 ? path : adminPath}?page=${index + 1}&limit=1`)
        .expect(200, {
          data: [{ ...item, createdAt: createdAt.toISOString() }],
          pagination: { page: index + 1, limit: 1, total: 2 },
        });
    }

    await requests.update(request.id, { status: 'QUOTED' });
    await admin.agent
      .post(adminPath)
      .set('X-CSRF-Token', admin.token)
      .send({ clientMessageId: randomUUID(), text: 'Quote clarification' })
      .expect(201);
    await requests.update(request.id, {
      status: 'REJECTED',
      rejectionReason: 'Fixture rejection',
    });
    await owner.agent
      .get(path)
      .expect(200)
      .expect(({ body }) => expect(body.data).toHaveLength(3));
    await admin.agent
      .get(adminPath)
      .expect(200)
      .expect(({ body }) => expect(body.data).toHaveLength(3));
    for (const [actor, endpoint] of [
      [owner, path],
      [admin, adminPath],
    ] as const) {
      await actor.agent
        .post(endpoint)
        .set('X-CSRF-Token', actor.token)
        .send({ clientMessageId: randomUUID(), text: 'New message' })
        .expect(409)
        .expect(({ body }) => expect(body.error.code).toBe('INVALID_STATE'));
    }
    await send().expect(201);
    expect(await messages.countBy({ customRequestId: request.id })).toBe(3);
  }, 20_000);

  it('reverts and reapplies the chat migration while preserving existing custom requests', async () => {
    const customer = await auth.seedUser();
    const { id } = await database.getRepository(CustomRequest).save({
      customerId: customer.id,
      type: 'BROKEN_PART',
      title: 'Before migration',
      description: 'Fixture',
      quantity: 1,
    });
    const runner = database.createQueryRunner();
    const migration = new CreateCustomRequestMessages1795824010000();
    await runner.startTransaction();
    try {
      await migration.down(runner);
      expect(await runner.hasTable('custom_request_messages')).toBe(false);
      await migration.up(runner);
      expect(await runner.hasTable('custom_request_messages')).toBe(true);
      expect(
        await runner.manager.findOneByOrFail(CustomRequest, { id }),
      ).toMatchObject({ customerId: customer.id, title: 'Before migration' });
      await expect(
        runner.manager.insert(CustomRequestMessage, {
          customRequestId: id,
          senderId: customer.id,
          senderRole: UserRole.CUSTOMER,
          clientMessageId: randomUUID(),
          text: '',
        }),
      ).rejects.toMatchObject({
        driverError: { constraint: 'custom_request_messages_text_ck' },
      });
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
