import { constants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { SeedRefusal } from './config.js';

// Linux statfs magic values for ext, XFS, Btrfs, tmpfs, overlay, ZFS and F2FS.
const localFilesystems = new Set([
  0xef53, 0x58465342, 0x9123683e, 0x01021994, 0x794c7630, 0x2fc12fc1,
  0xf2f52010,
]);

export async function assertLocalFilesystem(path: string): Promise<void> {
  const filesystem = await statfs(path).catch(() => undefined);
  if (
    process.platform !== 'linux' ||
    !filesystem ||
    !localFilesystems.has(filesystem.type >>> 0)
  ) {
    throw new SeedRefusal(
      'Seeding requires a supported local Linux filesystem for sockets and media.',
    );
  }
}

export async function checkMediaDirectory(directory: string): Promise<void> {
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!info) return;
  if (!info.isDirectory())
    throw new SeedRefusal(
      'Seed media directories must be real local directories.',
    );
  await assertLocalFilesystem(directory);
}

export interface Artwork {
  bytes: Buffer;
  filename: string;
}

export interface MediaFile {
  key: string;
  artwork: Artwork;
}

async function verifyFile(path: string, artwork: Artwork) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    throw new SeedRefusal('Seed media exists but cannot be opened safely.');
  });
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.size !== artwork.bytes.length ||
      !(await file.readFile()).equals(artwork.bytes)
    ) {
      throw new SeedRefusal(
        'Seed media key collides with different file contents.',
      );
    }
  } finally {
    await file.close();
  }
}

export async function installMedia(
  directory: string,
  files: Iterable<MediaFile>,
) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await checkMediaDirectory(directory);
  const staging = await mkdtemp(join(directory, '.db-seed-'));
  const staged = new Map<string, string>();
  let created = 0;
  let available = 0;
  try {
    for (const { key, artwork } of files) {
      let source = staged.get(artwork.filename);
      if (!source) {
        source = join(staging, basename(artwork.filename));
        await writeFile(source, artwork.bytes, { flag: 'wx', mode: 0o600 });
        staged.set(artwork.filename, source);
      }
      const target = join(directory, key);
      // Each key is independently unlinkable by the API. Only identical seed bytes share an inode.
      try {
        await link(source, target);
        created++;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await verifyFile(target, artwork);
      }
      available++;
    }
    return { available, created };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
