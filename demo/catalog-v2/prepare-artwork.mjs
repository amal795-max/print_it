import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { products } from './data.mjs';
import { assetDirectory, loadAssets, manifestPath, sha256 } from './assets.mjs';
import { renderProduct } from './render.mjs';

const { values } = parseArgs({
  options: {
    render: { type: 'boolean' },
    'photo-sources': { type: 'string' },
    'photo-directory': { type: 'string' },
  },
});

function xml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function svg(width, height, content) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`,
  );
}

async function optimizePhoto(entry, directory) {
  const { creator, title, license, source, licenseUrl, productKey } = entry;
  const caption = svg(
    640,
    60,
    `<rect width="640" height="60" fill="#f7f4ed"/>
  <g fill="#26374a" font-family="sans-serif" font-size="15">
  <text x="14" y="23">${xml(`${creator} / Wikimedia Commons / ${license}`)}</text>
  <text x="14" y="43" font-size="12">${xml(licenseUrl)}</text></g>`,
  );
  const optimized = await sharp(join(directory, productKey), {
    failOn: 'warning',
  })
    .rotate()
    .resize(640, 420, { fit: 'contain', background: '#f7f4ed' })
    .toBuffer();
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(title)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${xml(creator)}</rdf:li></rdf:Seq></dc:creator>
      <dc:source>${xml(source)}</dc:source>
      <dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${xml(license)}. Resized, padded, converted to WebP, and credited.</rdf:li></rdf:Alt></dc:rights>
      <xmpRights:WebStatement>${xml(licenseUrl)}</xmpRights:WebStatement>
    </rdf:Description>
  </rdf:RDF></x:xmpmeta>`;
  return sharp(optimized)
    .extend({ bottom: 60, top: 0, left: 0, right: 0, background: '#f7f4ed' })
    .composite([{ input: caption, top: 420, left: 0 }])
    .withXmp(xmp)
    .webp({ quality: 83 })
    .toBuffer();
}

async function optimizeIllustration(key) {
  const { background, pixels, width, height } = renderProduct(key);
  const input = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .resize(640, 480)
    .png()
    .toBuffer();
  return sharp(background)
    .composite([{ input }])
    .webp({ quality: 86 })
    .toBuffer();
}

if (values['photo-sources'] && (!values.render || !values['photo-directory']))
  throw new Error('Photo sources require --render and --photo-directory');

if (values.render) {
  const previous = await readFile(manifestPath, 'utf8')
    .then(JSON.parse)
    .catch((error) => {
      if (error.code === 'ENOENT') return { images: [] };
      throw error;
    });
  const newPhotos = values['photo-sources']
    ? JSON.parse(await readFile(values['photo-sources'], 'utf8'))
    : undefined;
  const photos = new Map(
    (
      newPhotos ??
      previous.images.filter(({ kind }) => kind === 'licensed-photo')
    ).map((entry) => [entry.productKey, entry]),
  );
  const images = [];
  for (const { key } of products) {
    const filename = `${key}.webp`;
    const file = new URL(filename, assetDirectory);
    const photo = photos.get(key);
    if (photo && !newPhotos) {
      images.push(photo);
      continue;
    }
    const bytes = photo
      ? await optimizePhoto(photo, values['photo-directory'])
      : await optimizeIllustration(key);
    const provenance = photo
      ? {
          ...photo,
          kind: 'licensed-photo',
          attribution:
            'Credit title, creator, source and license, and identify edits. See the visible credit and embedded XMP.',
          changes:
            'Rotated when needed, resized, padded, credited, and converted to WebP.',
          shareAlike: photo.license.includes('BY-SA'),
        }
      : {
          kind: 'original-illustration',
          source: './render.mjs',
          creator: 'Print It demo catalog (original procedural rendering)',
          license: null,
          licenseUrl: null,
          attribution:
            'No third-party source or attribution. No separate public license is claimed.',
        };
    await writeFile(file, bytes);
    images.push({
      productKey: key,
      filename,
      ...provenance,
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
    });
  }
  await writeFile(manifestPath, JSON.stringify({ images }, null, 2) + '\n');
}

const assets = await loadAssets(products);
const width = 240;
const height = 199;
const columns = 10;
const labels = [];
const composite = [];
for (const [i, { key }] of products.entries()) {
  const left = (i % columns) * width;
  const top = Math.floor(i / columns) * height;
  labels.push(
    `<text x="${left + width / 2}" y="${top + 189}" text-anchor="middle">${i + 1}. ${key}</text>`,
  );
  composite.push({
    input: await sharp(assets.get(key).bytes).resize(228, 171).toBuffer(),
    left: left + 6,
    top: top + 5,
  });
}
const canvasWidth = width * columns;
const canvasHeight = height * Math.ceil(products.length / columns);
const background = svg(
  canvasWidth,
  canvasHeight,
  `<rect width="100%" height="100%" fill="#fff"/>
<g font-family="sans-serif" font-size="13" fill="#26374a">${labels.join('')}</g>`,
);
await sharp(background)
  .composite(composite)
  .webp({ quality: 84 })
  .toFile(new URL('./contact-sheet.webp', import.meta.url).pathname);
