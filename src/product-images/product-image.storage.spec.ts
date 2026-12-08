import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalProductImageStorage } from './product-image.storage.js';

describe('LocalProductImageStorage', () => {
  let temp: string;
  let storage: LocalProductImageStorage;

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'print-it-product-images-'));
    storage = new LocalProductImageStorage(temp);
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  it('copies a staged image into local storage and streams its bytes', async () => {
    const data = Buffer.from('89504e470d0a1a0a', 'hex');
    const source = join(temp, 'staged');
    const key = '11111111-1111-4111-8111-111111111111.png';
    await writeFile(source, data);
    const file = {
      filename: key,
      path: source,
      mimetype: 'image/png',
      originalname: 'client.png',
      size: data.length,
    };
    await storage.write(file);
    await expect(storage.write(file)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(source)).toEqual(data);
    const result = await storage.open(key);
    expect(result).toMatchObject({
      mimeType: 'image/png',
      sizeBytes: data.length,
    });
    expect(await buffer(result.stream)).toEqual(data);
  });

  it('removes stored image files by key with extension', async () => {
    const key = '11111111-1111-4111-8111-111111111111.png';
    await writeFile(join(temp, key), 'image-bytes');

    await storage.remove(key);
    await expect(storage.remove(key)).resolves.toBeUndefined();
  });

  it('rejects unsafe keys', async () => {
    await expect(storage.open('../private-file')).rejects.toThrow(
      'Product image not found',
    );
    await expect(storage.remove('../private-file')).rejects.toThrow(
      'Product image not found',
    );
  });

  it('refuses to stream symbolic links even when their targets are images', async () => {
    const key = '11111111-1111-4111-8111-111111111111';
    const restrictedFile = join(temp, 'private-file');
    await writeFile(restrictedFile, Buffer.from('89504e470d0a1a0a', 'hex'));
    await symlink(restrictedFile, join(temp, key));

    await expect(storage.open(key)).rejects.toThrow('Product image not found');
  });
});
