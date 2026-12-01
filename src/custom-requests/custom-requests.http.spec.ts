import 'reflect-metadata';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource, type FindManyOptions, type FindOneOptions } from 'typeorm';
import { OtpService } from '../authentication/otp/otp.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { configureHttp } from '../http.config.js';
import { Quote } from '../quotes/quote.entity.js';
import { UsersService } from '../users/users.service.js';
import {
  AttachmentStorage,
  LocalAttachmentStorage,
} from './attachment-storage.js';
import {
  COLOR_PREFERENCES,
  MATERIAL_PREFERENCES,
} from './custom-request-preferences.js';
import { CustomRequest } from './custom-request.entity.js';
import { CustomRequestsModule } from './custom-requests.module.js';
import { RequestAttachment } from './request-attachment.entity.js';
import { MAX_PHOTO_BYTES } from './request-photo.js';

const base = '/api/v1/custom-requests';
const csrfPath = '/api/v1/auth/csrf-token';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const owner = {
  id: randomUUID(),
  email: 'owner@example.com',
  role: UserRole.CUSTOMER,
};
const other = {
  id: randomUUID(),
  email: 'other@example.com',
  role: UserRole.CUSTOMER,
};
const admin = {
  id: randomUUID(),
  email: 'admin@example.com',
  role: UserRole.ADMIN,
};
const fields = {
  type: 'BROKEN_PART',
  title: 'مقبض بديل',
  description: 'The original part cracked at the hinge.',
  quantity: '2',
};

const storedRequests = new Map<string, CustomRequest>();
const requestRepository = {
  findOne: vi.fn(
    async ({ where }: FindOneOptions<CustomRequest>) =>
      [...storedRequests.values()].find(
        (row) =>
          !Array.isArray(where) &&
          row.id === where?.id &&
          row.customerId === where.customerId,
      ) ?? null,
  ),
  find: vi.fn(
    async ({ where, skip = 0, take }: FindManyOptions<CustomRequest>) => {
      const rows = [...storedRequests.values()]
        .filter(
          (row) =>
            !Array.isArray(where) && row.customerId === where?.customerId,
        )
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.id.localeCompare(a.id),
        );
      return rows.slice(skip, take === undefined ? undefined : skip + take);
    },
  ),
  countBy: vi.fn(
    async ({ customerId }: { customerId: string }) =>
      [...storedRequests.values()].filter(
        (row) => row.customerId === customerId,
      ).length,
  ),
};
const attachmentRepository = {
  findOne: vi.fn(async ({ where }: FindOneOptions<RequestAttachment>) => {
    if (!where || Array.isArray(where)) return null;
    const parent =
      typeof where.requestId === 'string'
        ? storedRequests.get(where.requestId)
        : undefined;
    if (
      !parent ||
      (typeof where.request === 'object' &&
        'customerId' in where.request &&
        where.request.customerId !== parent.customerId)
    )
      return null;
    return parent.attachments.find((row) => row.id === where.id) ?? null;
  }),
};
const writeAttachments = vi.fn((rows: RequestAttachment[]) =>
  rows.map((row) => Object.assign(row, { id: randomUUID(), createdAt })),
);
const dataSource = {
  options: { type: 'postgres' },
  entityMetadatas: [],
  getRepository(entity: unknown) {
    if (entity === CustomRequest) return requestRepository;
    if (entity === RequestAttachment) return attachmentRepository;
    return {};
  },
  transaction: vi.fn(
    async (work: (manager: unknown) => Promise<CustomRequest>) => {
      const row = await work({
        create: <T extends CustomRequest | RequestAttachment>(
          entity: new () => T,
          input: Partial<T>,
        ) => Object.assign(new entity(), input),
        save: async (row: CustomRequest | RequestAttachment[]) =>
          Array.isArray(row)
            ? writeAttachments(row)
            : Object.assign(row, {
                id: randomUUID(),
                createdAt,
                updatedAt: createdAt,
              }),
      });
      storedRequests.set(row.id, row);
      return row;
    },
  ),
};

@Global()
@Module({
  providers: [{ provide: DataSource, useValue: dataSource }],
  exports: [DataSource],
})
class TestDatabaseModule {}

describe('Custom Requests HTTP API', () => {
  let app: INestApplication;
  let directory: string;
  let storage: LocalAttachmentStorage;
  let png: Buffer;
  let jpeg: Buffer;
  let webp: Buffer;

  beforeAll(async () => {
    const image = sharp({
      create: { width: 32, height: 32, channels: 3, background: '#5C8867' },
    });
    [png, jpeg, webp] = await Promise.all([
      image.clone().png().toBuffer(),
      image.clone().jpeg().toBuffer(),
      image.clone().webp().toBuffer(),
    ]);
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    storedRequests.clear();
    directory = await mkdtemp(join(tmpdir(), 'print-it-custom-http-'));
    storage = new LocalAttachmentStorage(directory);
    const module = await Test.createTestingModule({
      imports: [TestDatabaseModule, CustomRequestsModule],
    })
      .overrideProvider(AttachmentStorage)
      .useValue(storage)
      .overrideProvider(UsersService)
      .useValue({
        findByEmailWithPassword: async (email: string) => {
          const user = [owner, other, admin].find(
            (account) => account.email === email,
          );
          return user ? { ...user, isVerified: true, createdAt } : null;
        },
        validatePassword: async () => true,
      })
      .overrideProvider(OtpService)
      .useValue({})
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          SESSION_STORE: 'memory',
          SESSION_NAME: 'sid',
          SESSION_SECRET: 'custom-requests-http-test-only',
          SESSION_MAX_AGE: '86400000',
          NODE_ENV: 'test',
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function login(actor = owner) {
    const agent = request.agent(app.getHttpServer());
    const initial = (await agent.get(csrfPath).expect(200)).body.csrfToken;
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', initial)
      .send({ email: actor.email, password: 'LocalFixture1!' })
      .expect(200);
    return {
      agent,
      initial,
      token: (await agent.get(csrfPath).expect(200)).body.csrfToken,
    };
  }

  function upload(
    agent: ReturnType<typeof request.agent>,
    token: string,
    values: Record<string, string> = fields,
  ) {
    const submission = agent.post(base).set('X-CSRF-Token', token);
    for (const [name, value] of Object.entries(values))
      submission.field(name, value);
    return submission;
  }

  function withPng(submission: ReturnType<typeof upload>) {
    return submission.attach('photos', png, {
      filename: 'part.png',
      contentType: 'image/png',
    });
  }

  it.each([1, 2, 3, 4, 5])(
    'creates a SUBMITTED request with %i validated photos',
    async (count) => {
      const { agent, token } = await login();
      const measurements = {
        lengthMm: 25.5,
        holeDiameterMm: 3,
        notes: 'القياس تقريبي',
      };
      const submission = upload(agent, token, {
        ...fields,
        measurementsJson: JSON.stringify(measurements),
        preferredMaterial: 'TPU',
        preferredColor: 'MULTICOLOR',
      });
      const photos = [
        { file: png, fileName: 'قطعة.png', mimeType: 'image/png' },
        { file: jpeg, fileName: 'side.jpg', mimeType: 'image/jpeg' },
        { file: webp, fileName: 'top.webp', mimeType: 'image/webp' },
        { file: png, fileName: 'top.png', mimeType: 'image/png' },
        { file: jpeg, fileName: 'back.jpg', mimeType: 'image/jpeg' },
      ].slice(0, count);
      for (const { file, fileName, mimeType } of photos) {
        submission.attach('photos', file, {
          filename: '../' + fileName,
          contentType: mimeType,
        });
      }
      const { body } = await submission.expect(201);
      const stored = storedRequests.get(body.id)!;
      expect(body).toEqual({
        ...fields,
        id: stored.id,
        customerId: owner.id,
        quantity: 2,
        preferredMaterial: 'TPU',
        preferredColor: 'MULTICOLOR',
        measurements,
        status: 'SUBMITTED',
        reviewNote: null,
        rejectionReason: null,
        quoteId: null,
        sourceRequestId: null,
        attachments: photos.map(({ file, fileName, mimeType }, index) => {
          const { id } = stored.attachments[index];
          return {
            id,
            fileName,
            mimeType,
            sizeBytes: file.length,
            contentUrl: `${base}/${stored.id}/attachments/${id}/content`,
          };
        }),
        createdAt: createdAt.toISOString(),
        updatedAt: createdAt.toISOString(),
      });
      expect(stored).toMatchObject({
        preferredMaterial: 'TPU',
        preferredColor: 'MULTICOLOR',
      });
      expect(stored.attachments.map(({ sizeBytes }) => sizeBytes)).toEqual(
        photos.map(({ file }) => String(file.length)),
      );
      expect((await readdir(directory)).sort()).toEqual(
        stored.attachments.map(({ storageKey }) => storageKey).sort(),
      );
    },
  );

  it('rejects uploads without a session or with a missing, stale, or cross-session CSRF token', async () => {
    const anonymous = request.agent(app.getHttpServer());
    const anonymousToken = (await anonymous.get(csrfPath).expect(200)).body
      .csrfToken;
    await withPng(upload(anonymous, anonymousToken)).expect(401);
    await anonymous.get(base).expect(401);
    await anonymous.get(`${base}/${randomUUID()}`).expect(401);
    const { agent, initial } = await login();
    const foreign = await login(other);
    await withPng(agent.post(base)).expect(403);
    for (const token of [initial, foreign.token, 'invalid']) {
      const { body } = await withPng(upload(agent, token)).expect(403);
      expect(body.error.code).toBe('CSRF_TOKEN_INVALID');
    }
    const administrator = await login(admin);
    await withPng(upload(administrator.agent, administrator.token)).expect(403);
    await administrator.agent.get(base).expect(403);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it('rejects unsupported, empty, mislabeled, corrupt, oversized, and excessive files', async () => {
    const { agent, token } = await login();
    await agent.post(base).set('X-CSRF-Token', token).send(fields).expect(415);
    await upload(agent, token).expect(400);
    for (const [file, filename, contentType, status] of [
      [png, 'image.png', 'text/plain', 415],
      [jpeg, 'image.png', 'image/png', 415],
      [Buffer.from('not an image'), 'image.png', 'image/png', 415],
      [png.subarray(0, 54), 'image.png', 'image/png', 415],
      [Buffer.alloc(0), 'empty.png', 'image/png', 400],
      [Buffer.alloc(MAX_PHOTO_BYTES + 1), 'large.png', 'image/png', 413],
    ] as const) {
      await upload(agent, token)
        .attach('photos', file, { filename, contentType })
        .expect(status);
    }
    await upload(agent, token).attach('images', png, 'photo.png').expect(400);
    const excess = upload(agent, token);
    for (let i = 0; i < 6; i++) withPng(excess);
    await excess.expect(400);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it('accepts a valid image at the exact 10 MiB boundary', async () => {
    // JPEG application segments can pad the file without changing its pixels.
    const segments = [jpeg.subarray(0, 2)];
    let remaining = MAX_PHOTO_BYTES - jpeg.length;
    while (remaining > 0) {
      const segment = Buffer.alloc(Math.min(remaining, 60_000));
      segment.set([0xff, 0xef]);
      segment.writeUInt16BE(segment.length - 2, 2);
      segments.push(segment);
      remaining -= segment.length;
    }
    const image = Buffer.concat([...segments, jpeg.subarray(2)]);
    const { agent, token } = await login();
    const { body } = await upload(agent, token)
      .attach('photos', image, 'padded.jpg')
      .expect(201);
    expect(body.attachments[0].sizeBytes).toBe(MAX_PHOTO_BYTES);
  });

  it('rejects invalid fields, measurements, and list parameters', async () => {
    const { agent, token } = await login();
    for (const [field, value] of [
      ['type', 'OTHER'],
      ['title', 'ab'],
      ['title', 'a'.repeat(181)],
      ['description', 'short'],
      ['description', 'a'.repeat(5001)],
      ['quantity', '0'],
      ['quantity', '1.5'],
      ['quantity', '101'],
      ['sourceRequestId', randomUUID()],
      ['material', 'PETG'],
      ['color', 'black'],
      ['preferredMaterial', ' '],
      ['preferredMaterial', 'Nylon'],
      ['preferredMaterial', 'petg'],
      ['preferredMaterial', ' PETG '],
      ['preferredMaterial', 'MULTICOLOR'],
      ['preferredColor', ''],
      ['preferredColor', 'أزرق مطفي'],
      ['preferredColor', 'black\tblue'],
      ['preferredColor', 'BLACK '],
      ['preferredColor', 'PLA'],
    ]) {
      const response = await withPng(
        upload(agent, token, { ...fields, [field]: value }),
      ).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details.fields).toContainEqual(
        expect.objectContaining({ field }),
      );
    }
    const duplicate = upload(agent, token).field('quantity', '3');
    await withPng(duplicate).expect(400);
    await withPng(
      upload(agent, token, { ...fields, preferredColor: 'BLUE' }).field(
        'preferredColor',
        'BLACK',
      ),
    ).expect(400);
    const badMeasurements = await withPng(
      upload(agent, token, {
        ...fields,
        measurementsJson: '{"lengthMm":"30"}',
      }),
    ).expect(400);
    expect(badMeasurements.body.error.details.fields[0].field).toBe(
      'measurementsJson',
    );
    for (const query of [
      'page=0',
      'page=2.5',
      'page=1&page=2',
      'limit=0',
      'limit=101',
      'status=SUBMITTED',
    ]) {
      await agent.get(`${base}?${query}`).expect(400);
    }
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('paginates only the customer’s requests and preserves saved legacy preferences and quote metadata', async () => {
    const { agent, token } = await login();
    const foreign = await login(other);
    const first = (await withPng(upload(agent, token)).expect(201)).body;
    const newest = (
      await withPng(
        upload(agent, token, {
          ...fields,
          preferredMaterial: 'PETG',
          preferredColor: 'BLUE',
        }),
      ).expect(201)
    ).body;
    expect(first).toMatchObject({
      preferredMaterial: null,
      preferredColor: null,
    });
    expect(storedRequests.get(first.id)).toMatchObject({
      preferredMaterial: null,
      preferredColor: null,
    });
    expect(newest).toMatchObject({
      preferredMaterial: 'PETG',
      preferredColor: 'BLUE',
    });
    const excluded = (
      await withPng(upload(foreign.agent, foreign.token)).expect(201)
    ).body;
    const later = new Date('2026-02-01T00:00:00.000Z');
    const quoteId = randomUUID();
    const legacyPreferences = {
      preferredMaterial: 'Nylon if available',
      preferredColor: 'أسود مطفي مع حواف زرقاء',
    };
    Object.assign(storedRequests.get(newest.id)!, {
      ...legacyPreferences,
      createdAt: later,
      updatedAt: later,
      status: 'QUOTED',
      quote: Object.assign(new Quote(), {
        id: quoteId,
        estimatedCost: '55.00',
      }),
    });
    const expectedNewest = {
      ...newest,
      ...legacyPreferences,
      createdAt: later.toISOString(),
      updatedAt: later.toISOString(),
      status: 'QUOTED',
      quoteId,
    };

    await agent.get(base).expect(200, {
      data: [expectedNewest, first],
      pagination: { page: 1, limit: 20, total: 2 },
    });
    await agent.get(`${base}?page=2&limit=1`).expect(200, {
      data: [first],
      pagination: { page: 2, limit: 1, total: 2 },
    });
    expect(requestRepository.find).toHaveBeenLastCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          preferredMaterial: true,
          preferredColor: true,
        }),
        where: { customerId: owner.id },
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: 1,
        take: 1,
      }),
    );
    expect(requestRepository.countBy).toHaveBeenLastCalledWith({
      customerId: owner.id,
    });
    await agent
      .get(`${base}?page=3&limit=1`)
      .expect(200, { data: [], pagination: { page: 3, limit: 1, total: 2 } });
    await agent.get(`${base}/${newest.id}`).expect(200, expectedNewest);
    await agent.get(`${base}/${excluded.id}`).expect(404);
    await agent.get(`${base}/not-a-uuid`).expect(404);
    await foreign.agent.get(`${base}/${newest.id}`).expect(404);
  });

  it('serves multipart preference enums and nullable string responses in Swagger', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    const create =
      body.paths['/custom-requests'].post.requestBody.content[
        'multipart/form-data'
      ];
    expect(create.schema.$ref).toBe(
      '#/components/schemas/CreateCustomMultipart',
    );
    const { CreateCustomMultipart, CustomRequest } = body.components.schemas;
    for (const [field, values] of [
      ['preferredMaterial', MATERIAL_PREFERENCES],
      ['preferredColor', COLOR_PREFERENCES],
    ] as const) {
      expect(CreateCustomMultipart.required).not.toContain(field);
      expect(CreateCustomMultipart.properties[field]).toMatchObject({
        type: 'string',
        enum: values,
      });
      expect(CustomRequest.properties[field]).toMatchObject({
        type: 'string',
        nullable: true,
      });
      expect(CustomRequest.properties[field]).not.toHaveProperty('enum');
    }
  });

  it('streams private image bytes only to the owner or an administrator', async () => {
    const { agent, token } = await login();
    const foreign = await login(other);
    const administrator = await login(admin);
    const { body } = await withPng(upload(agent, token)).expect(201);
    const { contentUrl, id } = body.attachments[0];
    const replacement = (await withPng(upload(agent, token)).expect(201)).body;
    await request(app.getHttpServer()).get(contentUrl).expect(401);
    await foreign.agent.get(contentUrl).expect(404);
    await administrator.agent.get(`${base}/${body.id}`).expect(403);
    for (const authorized of [agent, administrator.agent]) {
      const response = await authorized
        .get(contentUrl)
        .expect('Content-Type', 'image/png')
        .expect('Cache-Control', 'private, no-store')
        .expect('X-Content-Type-Options', 'nosniff')
        .expect('Content-Length', String(png.length))
        .expect(200);
      expect(response.body).toEqual(png);
      await authorized
        .get(`${base}/${replacement.id}/attachments/${id}/content`)
        .expect(404);
    }
    await agent
      .get(`${base}/${body.id}/attachments/invalid/content`)
      .expect(404);
    await storage.remove(
      storedRequests.get(body.id)!.attachments[0].storageKey,
    );
    await agent.get(contentUrl).expect(404);
  });

  it('cleans up stored photos when metadata persistence fails', async () => {
    const { agent, token } = await login();
    writeAttachments.mockImplementationOnce(() => {
      throw new Error('fixture database failure');
    });
    await withPng(withPng(upload(agent, token))).expect(500);
    expect(writeAttachments).toHaveBeenCalledOnce();
    expect(storedRequests.size).toBe(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it('cleans up earlier photos and avoids database writes when a later storage write fails', async () => {
    const { agent, token } = await login();
    const write = storage.write.bind(storage);
    vi.spyOn(storage, 'write')
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('fixture disk failure'));
    await withPng(withPng(upload(agent, token))).expect(500);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it('keeps files when the caller loses the transaction result after commit', async () => {
    const { agent, token } = await login();
    const commit = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction.mockImplementationOnce(async (work) => {
      await commit(work);
      throw new Error('fixture connection loss after commit');
    });

    await withPng(upload(agent, token)).expect(500);
    const { body } = await agent.get(base).expect(200);
    expect(body.pagination.total).toBe(1);
    await agent.get(body.data[0].attachments[0].contentUrl).expect(200);
  });
});
