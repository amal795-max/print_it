import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

export const assetDirectory = new URL('./assets/', import.meta.url);
export const manifestPath = new URL('./image-manifest.json', import.meta.url);

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

const allowedLicenses = new Map([
  ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ['Public domain', 'https://creativecommons.org/publicdomain/mark/1.0/'],
  ['CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0/'],
  ['CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0/'],
  ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
]);

export async function loadAssets(definitions) {
  const { images } = JSON.parse(await readFile(manifestPath, 'utf8'));
  const assets = new Map();
  const hashes = new Set();
  const originals = new Set();
  const keys = new Set(definitions.map(({ key }) => key));

  for (const entry of images) {
    const {
      productKey,
      filename,
      source,
      originalUrl,
      creator,
      license,
      licenseUrl,
      attribution,
      kind,
      sizeBytes,
    } = entry;
    if (
      !keys.has(productKey) ||
      assets.has(productKey) ||
      filename !== `${productKey}.webp`
    )
      throw new Error(
        `Unexpected or duplicate image manifest entry: ${productKey}`,
      );
    if (!creator || !attribution || !source)
      throw new Error(`Missing image provenance for ${productKey}`);

    if (kind === 'licensed-photo') {
      if (
        !source.startsWith('https://commons.wikimedia.org/wiki/File:') ||
        !originalUrl?.startsWith(
          'https://upload.wikimedia.org/wikipedia/commons/',
        ) ||
        originals.has(originalUrl) ||
        !allowedLicenses.has(license) ||
        licenseUrl !== allowedLicenses.get(license) ||
        !entry.verifiedOn
      )
        throw new Error(`Unverified source or license for ${productKey}`);
      originals.add(originalUrl);
    } else if (
      kind !== 'original-illustration' ||
      source !== './render.mjs' ||
      license !== null ||
      licenseUrl !== null
    ) {
      throw new Error(`Unexpected artwork provenance for ${productKey}`);
    }

    const bytes = await readFile(new URL(filename, assetDirectory));
    const image = sharp(bytes, { limitInputPixels: 640 * 480 });
    const metadata = await image.metadata();
    const pixelHash = sha256(await image.removeAlpha().raw().toBuffer());
    if (
      metadata.format !== 'webp' ||
      metadata.width !== 640 ||
      metadata.height !== 480 ||
      bytes.length !== sizeBytes ||
      bytes.length > 200_000 ||
      sha256(bytes) !== entry.sha256 ||
      hashes.has(pixelHash)
    )
      throw new Error(`Invalid or duplicate WebP for ${productKey}`);
    hashes.add(pixelHash);
    assets.set(productKey, { bytes, filename, kind });
  }

  const missing = [...keys].filter((key) => !assets.has(key));
  if (missing.length)
    throw new Error(`Missing reviewed images: ${missing.join(', ')}`);
  return assets;
}
