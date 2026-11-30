import { Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

export abstract class AttachmentStorage {
  abstract write(data: Buffer): Promise<string>;
  abstract open(key: string, sizeBytes: number): Promise<Readable>;
  abstract remove(key: string): Promise<void>;
}

export class LocalAttachmentStorage implements AttachmentStorage {
  private readonly logger = new Logger(LocalAttachmentStorage.name);

  constructor(private readonly directory: string) {}

  async write(data: Buffer): Promise<string> {
    const key = randomUUID();
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const file = await open(this.path(key), 'wx', 0o600);
    try {
      try {
        await file.writeFile(data);
      } finally {
        await file.close();
      }
    } catch (error) {
      try {
        await this.remove(key);
      } catch {
        this.logger.warn('Could not remove a partially written attachment');
      }
      throw error;
    }
    return key;
  }

  async open(key: string, sizeBytes: number): Promise<Readable> {
    const file = await open(
      this.path(key),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ELOOP') {
        throw new NotFoundException('Attachment not found');
      }
      throw error;
    });

    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size !== sizeBytes) {
        throw new NotFoundException('Attachment not found');
      }
      return file.createReadStream();
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    await unlink(this.path(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  private path(key: string): string {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        key,
      )
    ) {
      throw new NotFoundException('Attachment not found');
    }
    return join(this.directory, key);
  }
}
