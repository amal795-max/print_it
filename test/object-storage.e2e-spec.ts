import 'reflect-metadata';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { ProductImage } from '../src/product-images/product-image.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';

it('preserves image and attachment access when using S3 with migrated PostgreSQL', async () => {
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  const uploads: {
    signed: boolean;
    encoding: unknown;
    declaredLength: number;
  }[] = [];
  const productPrefix = '/storage/v1/s3/products/';
  const attachmentPrefix = '/storage/v1/s3/custom-requests/';
  let losePutAcknowledgement = false;
  let breakDownload: 'before-bytes' | 'after-bytes' | undefined;

  const storage = createServer(async (req, res) => {
    const key = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method === 'PUT') {
      uploads.push({
        signed:
          req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') ?? false,
        encoding: req.headers['content-encoding'],
        declaredLength: Number(req.headers['content-length']),
      });
      objects.set(key, {
        bytes: await buffer(req),
        type: req.headers['content-type'] ?? '',
      });
      if (losePutAcknowledgement) {
        res.writeHead(500, { 'Content-Type': 'application/xml' });
        res.end(
          '<Error><Code>InternalError</Code><Message>provider diagnostics</Message></Error>',
        );
        return;
      }
      res.end();
    } else if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204).end();
    } else if (req.method === 'GET') {
      const object = objects.get(key);
      if (!object) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      res.writeHead(200, {
        'Content-Type': object.type,
        'Content-Length': object.bytes.length,
      });
      if (breakDownload) {
        res.flushHeaders();
        if (breakDownload === 'after-bytes') {
          res.write(object.bytes.subarray(0, 8));
        }
        setTimeout(() => res.destroy(), 100);
        return;
      }
      res.end(object.bytes);
    } else {
      res.writeHead(405).end();
    }
  });
  storage.listen(0, '127.0.0.1');
  await once(storage, 'listening');
  const harness = createPostgresHarness({
    s3Port: (storage.address() as AddressInfo).port,
  });
  try {
    const app = await harness.start();
    const { client, seedUser, signIn } = await createAuthFixtures(app);
    const publicClient = client();
    const database = app.get(DataSource);
    const admin = await signIn(await seedUser(UserRole.ADMIN));
    const customer = await signIn(await seedUser(UserRole.CUSTOMER));
    const other = await signIn(await seedUser(UserRole.CUSTOMER));
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: 'black' },
    })
      .png()
      .toBuffer();
    const file = { filename: 'fixture.png', contentType: 'image/png' };

    const { body: product } = await admin.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', admin.token)
      .send({
        title: 'Storage fixture',
        description: 'A sample replacement part',
      })
      .expect(201);
    const productPath = `/api/v1/admin/products/${product.id}`;
    const uploadProductImage = (sortOrder: number) =>
      admin.agent
        .post(`${productPath}/images`)
        .set('X-CSRF-Token', admin.token)
        .field('sortOrder', String(sortOrder))
        .attach('image', png, file);
    losePutAcknowledgement = true;
    const failure = await uploadProductImage(0).expect(503);
    expect(failure.body.error).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: 'File storage unavailable',
      details: {},
    });
    expect(objects.size).toBe(0);
    const imageRows = database.getRepository(ProductImage);
    expect(await imageRows.count()).toBe(0);

    losePutAcknowledgement = false;
    await database.query(
      'ALTER TABLE product_images ADD CONSTRAINT fixture_reject_sort_order CHECK (sort_order <> 77)',
    );
    await uploadProductImage(77).expect(500);
    expect(await imageRows.count()).toBe(0);
    expect(objects.size).toBe(0);

    const { body: image } = await uploadProductImage(0).expect(201);
    const mediaPath = new URL(image.url).pathname;
    const productObjectKey = `${productPrefix}${mediaPath.split('/').pop()}`;
    expect(objects.get(productObjectKey)?.bytes).toEqual(png);
    await publicClient.get(mediaPath).expect(404);
    await customer.agent.get(mediaPath).expect(404);
    expect((await admin.agent.get(mediaPath).expect(200)).body).toEqual(png);
    await admin.agent
      .post(`${productPath}/variants`)
      .set('X-CSRF-Token', admin.token)
      .send({
        sku: 'FIXTURE-PETG',
        material: 'PETG',
        color: 'Black',
        price: '10.00',
        fulfillmentMode: 'IN_STOCK',
        stockQuantity: 2,
        isActive: true,
      })
      .expect(201);
    await admin.agent
      .patch(productPath)
      .set('X-CSRF-Token', admin.token)
      .send({ isActive: true })
      .expect(200);
    expect((await publicClient.get(mediaPath).expect(200)).body).toEqual(png);
    breakDownload = 'before-bytes';
    await publicClient
      .get(mediaPath)
      .expect('Content-Type', /application\/json/)
      .expect(503, failure.body);
    breakDownload = 'after-bytes';
    await expect(publicClient.get(mediaPath)).rejects.toThrow('aborted');
    breakDownload = undefined;
    await admin.agent
      .patch(productPath)
      .set('X-CSRF-Token', admin.token)
      .send({ isActive: false })
      .expect(200);
    await admin.agent
      .delete(`${productPath}/images/${image.id}`)
      .set('X-CSRF-Token', admin.token)
      .expect(204);
    expect(objects.has(productObjectKey)).toBe(false);

    const { body: customRequest } = await customer.agent
      .post('/api/v1/custom-requests')
      .set('X-CSRF-Token', customer.token)
      .field('type', 'BROKEN_PART')
      .field('title', 'Fixture photo')
      .field('description', 'A replacement part with a private photo')
      .field('quantity', '1')
      .attach('photos', png, file)
      .expect(201);
    const [attachment] = customRequest.attachments;
    const [attachmentKey] = objects.keys();
    expect(attachmentKey).toMatch(
      new RegExp(`^${attachmentPrefix}[a-f0-9-]{36}$`),
    );
    expect(attachment).not.toHaveProperty('storageKey');
    await publicClient.get(attachment.contentUrl).expect(401);
    await other.agent.get(attachment.contentUrl).expect(404);
    expect(
      (await customer.agent.get(attachment.contentUrl).expect(200)).body,
    ).toEqual(png);
    expect(
      (await admin.agent.get(attachment.contentUrl).expect(200)).body,
    ).toEqual(png);
    objects.delete(attachmentKey);
    await customer.agent.get(attachment.contentUrl).expect(404);

    expect(uploads).toEqual(
      Array.from({ length: 4 }, () => ({
        signed: true,
        encoding: undefined,
        declaredLength: png.length,
      })),
    );
  } finally {
    try {
      await harness.stop();
    } finally {
      storage.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        storage.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
}, 25_000);
