import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  it('creates multer diskStorage options', () => {
    const options = storage.createMulterOptions();
    const { limits } = options;
    expect(options.storage).toBeDefined();
    expect(typeof limits === 'function' ? undefined : limits?.files).toBe(1);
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
