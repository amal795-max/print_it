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
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { sessionGuardProviders } from '../authentication/guards/session-guard.providers.js';
import {
  DataSource,
  In,
  type FindManyOptions,
  type FindOneOptions,
  type FindOperator,
  type FindOptionsWhere,
} from 'typeorm';
import { OtpService } from '../authentication/otp/otp.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { configureHttp } from '../http.config.js';
import { Quote } from '../quotes/quote.entity.js';
import { User } from '../users/user.entity.js';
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
const adminBase = '/api/v1/admin/custom-requests';
const csrfPath = '/api/v1/auth/csrf-token';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const owner = {
  id: randomUUID(),
  fullName: 'Request Owner',
  email: 'owner@example.com',
  phone: '+963912345670',
  role: UserRole.CUSTOMER,
};
const other = {
  id: randomUUID(),
  fullName: 'Second Customer',
  email: 'other@example.com',
  phone: '+963912345671',
  role: UserRole.CUSTOMER,
};
const admin = {
  id: randomUUID(),
  fullName: 'Request Admin',
  email: 'admin@example.com',
  phone: '+963912345672',
  role: UserRole.ADMIN,
};
const fields = {
  type: 'BROKEN_PART',
  title: 'مقبض بديل',
  description: 'The original part cracked at the hinge.',
  quantity: '2',
};

const storedRequests = new Map<string, CustomRequest>();
const customerSelect = { id: true, fullName: true, email: true, phone: true };
const users = [owner, other].map((user) => ({ ...user, credentialVersion: 1 }));
const findCustomers = vi.fn(
  async (
    _entity: typeof User,
    options: { where: { id: FindOperator<string[]> } },
  ) => users.filter(({ id }) => options.where.id.value.includes(id)),
);
const findCustomer = vi.fn(
  async (_entity: typeof User, options: { where: { id: string } }) =>
    users.find(({ id }) => id === options.where.id) ?? null,
);
const findCustomerInTransaction = vi.fn(
  async (options: FindOneOptions<CustomRequest>) => {
    const id = !Array.isArray(options.where) && options.where?.id;
    return users.find((user) => user.id === id) ?? null;
  },
);
function matches(
  row: CustomRequest,
  where?: FindOneOptions<CustomRequest>['where'],
) {
  return (
    !Array.isArray(where) &&
    (where?.id === undefined || row.id === where.id) &&
    (where?.customerId === undefined || row.customerId === where.customerId) &&
    (where?.status === undefined || row.status === where.status)
  );
}

const requestRepository = {
  findOne: vi.fn(
    async ({ where }: FindOneOptions<CustomRequest>) =>
      [...storedRequests.values()].find((row) => matches(row, where)) ?? null,
  ),
  find: vi.fn(
    async ({ where, skip = 0, take }: FindManyOptions<CustomRequest>) => {
      const rows = [...storedRequests.values()]
        .filter((row) => matches(row, where))
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.id.localeCompare(a.id),
        );
      return rows.slice(skip, take === undefined ? undefined : skip + take);
    },
  ),
  countBy: vi.fn(
    async (where: FindOptionsWhere<CustomRequest>) =>
      [...storedRequests.values()].filter((row) => matches(row, where)).length,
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
const lockRequest = vi.fn(
  (rows: Map<string, CustomRequest>, options: FindOneOptions<CustomRequest>) =>
    [...rows.values()].find((row) => matches(row, options.where)) ?? null,
);
const updateRequest = vi.fn(
  (row: CustomRequest, values: Partial<CustomRequest>) => {
    for (const [field, value] of Object.entries(values)) {
      if (value !== undefined) Object.assign(row, { [field]: value });
    }
  },
);

let transactionTail = Promise.resolve();
const dataSource = {
  options: { type: 'postgres' },
  entityMetadatas: [],
  manager: { find: findCustomers, findOne: findCustomer },
  getRepository(entity: unknown) {
    if (entity === CustomRequest) return requestRepository;
    if (entity === RequestAttachment) return attachmentRepository;
    return {};
  },
  transaction: vi.fn((work: (manager: unknown) => Promise<unknown>) => {
    const transaction = transactionTail.then(async () => {
      const rows = new Map(
        [...storedRequests].map(([id, row]) => [
          id,
          Object.assign(new CustomRequest(), row, {
            attachments: [...row.attachments],
          }),
        ]),
      );
      const result = await work({
        create: <T extends CustomRequest | RequestAttachment>(
          entity: new () => T,
          input: Partial<T>,
        ) => Object.assign(new entity(), input),
        query: vi.fn().mockResolvedValue([]),
        save: async (input: CustomRequest | RequestAttachment[]) => {
          if (Array.isArray(input)) {
            const added = writeAttachments(input);
            for (const attachment of added) {
              rows.get(attachment.requestId)!.attachments.push(attachment);
            }
            return added;
          }
          Object.assign(input, {
            id: randomUUID(),
            createdAt,
            updatedAt: createdAt,
            attachments: [],
          });
          rows.set(input.id, input);
          return input;
        },
        findOne: async (
          entity: typeof CustomRequest | typeof User,
          options: FindOneOptions<CustomRequest>,
        ) =>
          entity === User
            ? findCustomerInTransaction(options)
            : lockRequest(rows, options),
        findBy: async (
          _entity: typeof RequestAttachment,
          where: { requestId: string },
        ) => rows.get(where.requestId)!.attachments,
        delete: async (
          _entity: typeof RequestAttachment,
          where: { requestId: string; id: FindOperator<string[]> },
        ) => {
          const row = rows.get(where.requestId)!;
          row.attachments = row.attachments.filter(
            ({ id }) => !where.id.value.includes(id),
          );
        },
        update: async (
          _entity: typeof CustomRequest,
          id: string,
          values: Partial<CustomRequest>,
        ) => updateRequest(rows.get(id)!, values),
        getRepository: () => ({
          findOne: async ({ where }: FindOneOptions<CustomRequest>) =>
            [...rows.values()].find((row) => matches(row, where)) ?? null,
        }),
      });
      for (const [id, row] of rows) storedRequests.set(id, row);
      return result;
    });
    transactionTail = transaction.then(
      () => undefined,
      () => undefined,
    );
    return transaction;
  }),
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
      imports: [TestDatabaseModule, AuthenticationModule, CustomRequestsModule],
      providers: sessionGuardProviders,
    })
      .overrideProvider(AttachmentStorage)
      .useValue(storage)
      .overrideProvider(UsersService)
      .useValue({
        findByEmailWithPassword: async (email: string) => {
          const user = [owner, other, admin].find(
            (account) => account.email === email,
          );
          return user
            ? { ...user, isVerified: true, createdAt, credentialVersion: 1 }
            : null;
        },
        findById: async (id: string) => {
          const user = [owner, other, admin].find(
            (account) => account.id === id,
          );
          return user
            ? { ...user, isVerified: true, createdAt, credentialVersion: 1 }
            : null;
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

  function review(
    administrator: Awaited<ReturnType<typeof login>>,
    id: string,
    body: object,
  ) {
    return administrator.agent
      .patch(`${adminBase}/${id}`)
      .set('X-CSRF-Token', administrator.token)
      .send(body);
  }

  function resubmit(customer: Awaited<ReturnType<typeof login>>, id: string) {
    return customer.agent
      .patch(`${base}/${id}`)
      .set('X-CSRF-Token', customer.token)
      .field('status', 'SUBMITTED');
  }

  async function askForInfo(
    administrator: Awaited<ReturnType<typeof login>>,
    id: string,
  ) {
    await review(administrator, id, { status: 'UNDER_REVIEW' }).expect(200);
    await review(administrator, id, {
      status: 'NEEDS_INFO',
      reviewNote: 'Please include the width.',
    }).expect(200);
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

  it('lists and filters across customers and returns only documented detail and attachment metadata', async () => {
    const customer = await login();
    const foreign = await login(other);
    const administrator = await login(admin);
    const first = (
      await withPng(upload(customer.agent, customer.token)).expect(201)
    ).body;
    const second = (
      await withPng(upload(foreign.agent, foreign.token)).expect(201)
    ).body;
    const { body: reviewed } = await review(administrator, second.id, {
      status: 'UNDER_REVIEW',
    }).expect(200);
    const { id, fullName, email, phone } = other;
    const secondCustomer = { id, fullName, email, phone };
    expect(reviewed.customer).toEqual(secondCustomer);
    expect(findCustomerInTransaction).toHaveBeenCalledExactlyOnceWith({
      where: { id: other.id },
      select: customerSelect,
    });
    expect(findCustomer).not.toHaveBeenCalled();
    const newest = storedRequests.get(second.id)!;
    newest.createdAt = new Date('2026-03-01T00:00:00Z');
    newest.preferredMaterial = 'Use nylon if available';
    const expected = {
      ...second,
      createdAt: newest.createdAt.toISOString(),
      updatedAt: newest.updatedAt.toISOString(),
      preferredMaterial: newest.preferredMaterial,
      status: 'UNDER_REVIEW',
      customer: secondCustomer,
    };
    const firstAdminResponse = {
      ...first,
      customer: {
        id: owner.id,
        fullName: owner.fullName,
        email: owner.email,
        phone: owner.phone,
      },
    };

    await administrator.agent
      .get(adminBase)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, {
        data: [expected, firstAdminResponse],
        pagination: { page: 1, limit: 20, total: 2 },
      });
    expect(findCustomers).toHaveBeenCalledExactlyOnceWith(User, {
      where: { id: In([other.id, owner.id]) },
      select: customerSelect,
    });
    await administrator.agent.get(`${adminBase}?page=2&limit=1`).expect(200, {
      data: [firstAdminResponse],
      pagination: { page: 2, limit: 1, total: 2 },
    });
    await administrator.agent
      .get(`${adminBase}?status=UNDER_REVIEW`)
      .expect(200, {
        data: [expected],
        pagination: { page: 1, limit: 20, total: 1 },
      });
    await administrator.agent.get(`${adminBase}?status=QUOTED`).expect(200, {
      data: [],
      pagination: { page: 1, limit: 20, total: 0 },
    });
    expect(findCustomers).toHaveBeenCalledTimes(3);
    for (const query of [
      'status=DRAFT',
      'status=SUBMITTED&status=QUOTED',
      'limit=101',
      'page=0',
    ]) {
      await administrator.agent.get(`${adminBase}?${query}`).expect(400);
    }
    await administrator.agent
      .get(`${adminBase}/${second.id}`)
      .expect(200, expected);
    expect(findCustomer).toHaveBeenCalledExactlyOnceWith(User, {
      where: { id: other.id },
      select: customerSelect,
    });
    await administrator.agent
      .get(expected.attachments[0].contentUrl)
      .expect(200);
    await administrator.agent.get(`${adminBase}/${randomUUID()}`).expect(404);
    await administrator.agent.get(`${adminBase}/invalid`).expect(404);

    const missingCustomerId = randomUUID();
    newest.customerId = missingCustomerId;
    const missing = {
      ...expected,
      customerId: missingCustomerId,
      customer: null,
    };
    await administrator.agent
      .get(`${adminBase}/${second.id}`)
      .expect(200, missing);
    await administrator.agent
      .get(`${adminBase}?status=UNDER_REVIEW`)
      .expect(200, {
        data: [missing],
        pagination: { page: 1, limit: 20, total: 1 },
      });
    const { body: rejected } = await review(administrator, second.id, {
      status: 'REJECTED',
      rejectionReason: 'Part unavailable.',
    }).expect(200);
    expect(rejected).toMatchObject({
      customerId: missingCustomerId,
      customer: null,
      status: 'REJECTED',
    });
  });

  it('enforces verified roles, session-bound CSRF, and resubmission ownership', async () => {
    const customer = await login();
    const foreign = await login(other);
    const administrator = await login(admin);
    const {
      body: { id },
    } = await withPng(upload(customer.agent, customer.token)).expect(201);
    const guest = request.agent(app.getHttpServer());
    const guestToken = (await guest.get(csrfPath).expect(200)).body.csrfToken;
    await guest.get(adminBase).expect(401);
    await guest.get(`${adminBase}/${id}`).expect(401);
    await guest
      .patch(`${adminBase}/${id}`)
      .set('X-CSRF-Token', guestToken)
      .send({ status: 'UNDER_REVIEW' })
      .expect(401);
    await guest
      .patch(`${base}/${id}`)
      .set('X-CSRF-Token', guestToken)
      .field('status', 'SUBMITTED')
      .expect(401);
    await customer.agent.get(adminBase).expect(403);
    await customer.agent.get(`${adminBase}/${id}`).expect(403);
    await review(customer, id, { status: 'UNDER_REVIEW' }).expect(403);
    expect(findCustomers).not.toHaveBeenCalled();
    expect(findCustomer).not.toHaveBeenCalled();
    expect(findCustomerInTransaction).not.toHaveBeenCalled();

    const csrfRejected = expect.objectContaining({
      code: 'CSRF_TOKEN_INVALID',
    });
    const { body: adminError } = await administrator.agent
      .patch(`${adminBase}/${id}`)
      .send({ status: 'UNDER_REVIEW' })
      .expect(403);
    expect(adminError.error).toEqual(csrfRejected);
    const { body: customerError } = await customer.agent
      .patch(`${base}/${id}`)
      .set('X-CSRF-Token', foreign.token)
      .field('status', 'SUBMITTED')
      .expect(403);
    expect(customerError.error).toEqual(csrfRejected);

    await resubmit(foreign, id).expect(404);
    await askForInfo(administrator, id);
    await resubmit(foreign, id).expect(404);
    await resubmit(administrator, id).expect(403);
    await resubmit(customer, randomUUID()).expect(404);
    await customer.agent
      .get(`${base}/${id}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe('NEEDS_INFO');
        expect(body).not.toHaveProperty('customer');
      });
  });

  it('starts review, requires the matching note or reason, and rejects invalid transitions', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const {
      body: { id },
    } = await withPng(upload(customer.agent, customer.token)).expect(201);

    await review(administrator, randomUUID(), {
      status: 'UNDER_REVIEW',
    }).expect(404);
    await review(administrator, id, {
      status: 'NEEDS_INFO',
      reviewNote: 'Please include the width.',
    }).expect(409);
    await review(administrator, id, {
      status: 'REJECTED',
      rejectionReason: 'Original part unavailable.',
    }).expect(409);
    await resubmit(customer, id).expect(409);
    const started = (
      await review(administrator, id, { status: 'UNDER_REVIEW' }).expect(200)
    ).body;
    expect(started).toMatchObject({
      status: 'UNDER_REVIEW',
      reviewNote: null,
      rejectionReason: null,
      quoteId: null,
    });
    expect(started.updatedAt).not.toBe(started.createdAt);
    expect(lockRequest).toHaveBeenLastCalledWith(expect.any(Map), {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    await review(administrator, id, { status: 'UNDER_REVIEW' }).expect(409);
    for (const body of [
      {},
      [],
      { status: 'QUOTED' },
      { status: 'SUBMITTED' },
      { status: 'NEEDS_INFO' },
      { status: 'NEEDS_INFO', reviewNote: '   \t ' },
      { status: 'NEEDS_INFO', reviewNote: 'x'.repeat(2001) },
      {
        status: 'NEEDS_INFO',
        reviewNote: 'Width',
        rejectionReason: 'Invalid shape',
      },
      { status: 'REJECTED' },
      { status: 'REJECTED', rejectionReason: 'no' },
      {
        status: 'REJECTED',
        rejectionReason: 'Invalid shape',
        quoteId: randomUUID(),
      },
      { status: 'UNDER_REVIEW', reviewNote: 'Extra review field' },
    ])
      await review(administrator, id, body).expect(400);

    const rejected = (
      await review(administrator, id, {
        status: 'REJECTED',
        rejectionReason: 'Cannot reproduce this part.',
      }).expect(200)
    ).body;
    expect(rejected).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Cannot reproduce this part.',
      quoteId: null,
    });
    await review(administrator, id, { status: 'UNDER_REVIEW' }).expect(409);
    await resubmit(customer, id).expect(409);
  });

  it('resubmits edited fields and multiple removals while keeping preferences and remaining attachments', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const original = (
      await withPng(
        withPng(
          withPng(
            upload(customer.agent, customer.token, {
              ...fields,
              preferredMaterial: 'TPU',
              preferredColor: 'MULTICOLOR',
              measurementsJson: '{"lengthMm":45}',
            }),
          ),
        ),
      ).expect(201)
    ).body;
    await askForInfo(administrator, original.id);
    const [first, second, kept] = original.attachments;
    const result = (
      await resubmit(customer, original.id)
        .field('title', 'Revised title')
        .field('description', 'Revised description with additional detail.')
        .field('quantity', '4')
        .field('measurementsJson', '{"widthMm":22,"notes":"At the base"}')
        .field('removeAttachmentIds', first.id)
        .field('removeAttachmentIds', second.id)
        .attach('photos', webp, {
          filename: 'replacement.webp',
          contentType: 'image/webp',
        })
        .expect(200)
    ).body;

    expect(result).toMatchObject({
      id: original.id,
      status: 'SUBMITTED',
      title: 'Revised title',
      description: 'Revised description with additional detail.',
      quantity: 4,
      preferredMaterial: 'TPU',
      preferredColor: 'MULTICOLOR',
      measurements: { widthMm: 22, notes: 'At the base' },
      reviewNote: 'Please include the width.',
    });
    expect(result.attachments).toHaveLength(2);
    expect(result.attachments).toContainEqual(kept);
    const added = result.attachments.find(
      ({ id }: { id: string }) => id !== kept.id,
    );
    expect(added).toMatchObject({
      mimeType: 'image/webp',
      fileName: 'replacement.webp',
    });
    await customer.agent
      .get(added.contentUrl)
      .expect(200)
      .expect(({ body }) => expect(body).toEqual(webp));
    await administrator.agent.get(kept.contentUrl).expect(200);
    await customer.agent.get(first.contentUrl).expect(404);
    await administrator.agent.get(second.contentUrl).expect(404);
    expect(await readdir(directory)).toHaveLength(2);
    await review(administrator, original.id, { status: 'UNDER_REVIEW' }).expect(
      200,
    );
  });

  it('preserves legacy preferences, blank or omitted measurements, and untouched photos', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const original = (
      await withPng(
        upload(customer.agent, customer.token, {
          ...fields,
          measurementsJson: '{"heightMm":9}',
        }),
      ).expect(201)
    ).body;
    const preferences = {
      preferredMaterial: 'Bamboo composite',
      preferredColor: 'Dark brown',
    };
    Object.assign(storedRequests.get(original.id)!, preferences);
    for (const measurements of [undefined, '   ']) {
      await askForInfo(administrator, original.id);
      const patch = resubmit(customer, original.id);
      if (measurements !== undefined)
        patch.field('measurementsJson', measurements);
      await patch.expect(200).expect(({ body }) => {
        expect(body).toMatchObject({
          ...preferences,
          measurements: { heightMm: 9 },
          attachments: original.attachments,
        });
      });
    }
    expect(await readdir(directory)).toHaveLength(1);
  });

  it('rejects invalid resubmission data, removal IDs, preferences, and images without modifying the request', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const foreign = await login(other);
    const original = (
      await withPng(upload(customer.agent, customer.token)).expect(201)
    ).body;
    const unrelated = (
      await withPng(upload(foreign.agent, foreign.token)).expect(201)
    ).body;
    const attachment = original.attachments[0];
    await askForInfo(administrator, original.id);

    await customer.agent
      .patch(`${base}/${original.id}`)
      .set('X-CSRF-Token', customer.token)
      .send({ status: 'SUBMITTED' })
      .expect(415);
    for (const [field, value] of [
      ['title', 'ab'],
      ['description', 'short'],
      ['quantity', '101'],
      ['measurementsJson', '{"widthMm":0}'],
      ['preferredMaterial', 'PLA'],
      ['preferredMaterial', 'Wood'],
      ['preferredColor', 'BLACK'],
      ['preferredColor', 'purple'],
      ['customerId', other.id],
      ['role', 'ADMIN'],
      ['type', 'FROM_IMAGE'],
      ['status', 'QUOTED'],
      ['removeAttachmentIds', 'not-a-uuid'],
      ['removeAttachmentIds', JSON.stringify([attachment.id])],
      ['removeAttachmentIds[]', attachment.id],
      ['removeAttachmentIds', unrelated.attachments[0].id],
    ])
      await resubmit(customer, original.id).field(field, value).expect(400);
    await customer.agent
      .patch(`${base}/${original.id}`)
      .set('X-CSRF-Token', customer.token)
      .field('title', 'Missing status')
      .expect(400);
    await resubmit(customer, original.id)
      .field('removeAttachmentIds', attachment.id)
      .field('removeAttachmentIds', attachment.id.toUpperCase())
      .expect(400);
    await resubmit(customer, original.id)
      .field('removeAttachmentIds', attachment.id)
      .expect(400);
    await resubmit(customer, original.id)
      .attach('photos', Buffer.from('fake'), {
        filename: 'fake.png',
        contentType: 'image/png',
      })
      .expect(415);
    await resubmit(customer, original.id)
      .attach('photos', Buffer.alloc(MAX_PHOTO_BYTES + 1), {
        filename: 'large.png',
        contentType: 'image/png',
      })
      .expect(413);
    await customer.agent
      .get(`${base}/${original.id}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'NEEDS_INFO',
          attachments: original.attachments,
        });
      });
    expect(await readdir(directory)).toHaveLength(2);
  });

  it('limits the final photo count and accepts replacing all five photos with the complete edit form', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const create = upload(customer.agent, customer.token);
    for (let index = 0; index < 5; index++) withPng(create);
    const { body } = await create.expect(201);
    await askForInfo(administrator, body.id);
    await withPng(resubmit(customer, body.id)).expect(400);
    const excessive = resubmit(customer, body.id);
    for (let index = 0; index < 6; index++) withPng(excessive);
    await excessive.expect(400);

    const replace = resubmit(customer, body.id)
      .field('title', 'Updated replacement')
      .field('description', 'Here are the updated measurements.')
      .field('quantity', '1')
      .field('measurementsJson', '{}');
    for (const { id } of body.attachments)
      withPng(replace.field('removeAttachmentIds', id));
    await replace.expect(200).expect(({ body: result }) => {
      expect(result.attachments).toHaveLength(5);
      expect(result.attachments).not.toEqual(body.attachments);
    });
    expect(await readdir(directory)).toHaveLength(5);
  });

  it('serializes competing reviews and resubmissions so stale writes fail', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const original = (
      await withPng(upload(customer.agent, customer.token)).expect(201)
    ).body;
    const starts = await Promise.all([
      review(administrator, original.id, { status: 'UNDER_REVIEW' }),
      review(administrator, original.id, { status: 'UNDER_REVIEW' }),
    ]);
    expect(starts.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    await review(administrator, original.id, {
      status: 'NEEDS_INFO',
      reviewNote: 'Missing width.',
    }).expect(200);
    const retries = await Promise.all([
      withPng(resubmit(customer, original.id)),
      withPng(resubmit(customer, original.id)),
    ]);
    expect(retries.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(retries.find(({ status }) => status === 409)?.body.error.code).toBe(
      'INVALID_STATE',
    );
    expect(lockRequest).toHaveBeenLastCalledWith(expect.any(Map), {
      where: { id: original.id, customerId: owner.id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(storedRequests.get(original.id)!.attachments).toHaveLength(2);
    expect(await readdir(directory)).toHaveLength(2);
  });

  it('compensates for resubmission storage and database failures while preserving the original files', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const original = (
      await withPng(upload(customer.agent, customer.token)).expect(201)
    ).body;
    await askForInfo(administrator, original.id);
    const before = await readdir(directory);
    const photo = original.attachments[0];
    const write = storage.write.bind(storage);
    vi.spyOn(storage, 'write')
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('fixture disk failure'));
    await withPng(
      withPng(
        resubmit(customer, original.id).field('removeAttachmentIds', photo.id),
      ),
    ).expect(500);
    expect(await readdir(directory)).toEqual(before);

    updateRequest.mockImplementationOnce(() => {
      throw new Error('fixture failure after attachment writes');
    });
    await withPng(
      resubmit(customer, original.id).field('removeAttachmentIds', photo.id),
    ).expect(500);
    expect(await readdir(directory)).toEqual(before);
    await customer.agent.get(photo.contentUrl).expect(200);
    await customer.agent
      .get(`${base}/${original.id}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'NEEDS_INFO',
          attachments: original.attachments,
        });
      });
  });

  it('keeps new files referenced after a lost resubmission commit acknowledgement', async () => {
    const customer = await login();
    const administrator = await login(admin);
    const original = (
      await withPng(upload(customer.agent, customer.token)).expect(201)
    ).body;
    await askForInfo(administrator, original.id);
    const commit = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction.mockImplementationOnce(async (work) => {
      await commit(work);
      throw new Error('fixture connection loss after commit');
    });
    await withPng(
      resubmit(customer, original.id).field(
        'removeAttachmentIds',
        original.attachments[0].id,
      ),
    ).expect(500);
    const result = (
      await customer.agent.get(`${base}/${original.id}`).expect(200)
    ).body;
    expect(result.status).toBe('SUBMITTED');
    expect(result.attachments).toHaveLength(1);
    await customer.agent.get(result.attachments[0].contentUrl).expect(200);
    await customer.agent.get(original.attachments[0].contentUrl).expect(404);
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
