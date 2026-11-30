import { createHash, randomUUID } from 'node:crypto';
import {
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalAttachmentStorage } from './attachment-storage.js';

describe('LocalAttachmentStorage', () => {
  let temp: string;
  let directory: string;
  let storage: LocalAttachmentStorage;

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'print-it-storage-'));
    directory = join(temp, 'attachments');
    storage = new LocalAttachmentStorage(directory);
  });

  afterEach(async () => {
    await rm(temp, { force: true, recursive: true });
  });

  it('writes distinct opaque keys with private permissions and reads the original bytes', async () => {
    const data = Buffer.from('fixture bytes');
    const first = await storage.write(data);
    const second = await storage.write(data);
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[a-f0-9-]{36}$/);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, first))).mode & 0o777).toBe(0o600);

    const stream = await storage.open(first, data.length);
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk);
    expect(hash.digest('hex')).toBe(
      createHash('sha256').update(data).digest('hex'),
    );

    await storage.remove(first);
    await storage.remove(first);
    await expect(storage.open(first, data.length)).rejects.toThrow(
      'Attachment not found',
    );
    expect(await readdir(directory)).toEqual([second]);
  });

  it('rejects traversal, symlinked files, and unexpected file lengths', async () => {
    const realFile = join(temp, 'private-file');
    await writeFile(realFile, 'secret');
    const key = await storage.write(Buffer.from('photo'));
    const link = randomUUID();
    await symlink(realFile, join(directory, link));

    for (const invalid of ['../private-file', realFile, link]) {
      await expect(storage.open(invalid, 6)).rejects.toThrow(
        'Attachment not found',
      );
    }
    await expect(storage.remove('../private-file')).rejects.toThrow(
      'Attachment not found',
    );
    await expect(storage.open(key, 6)).rejects.toThrow('Attachment not found');
  });
});
