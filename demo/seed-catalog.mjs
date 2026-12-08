import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { catalog, combination, counts, loadAssets } from './catalog-data.mjs';
import { CatalogHttp, targetOrigin } from './catalog-http.mjs';

const usage = `Usage: npm run seed:catalog -- [--count 20|50|100|200] [--base-url ORIGIN]
       [--localize-arabic | --repair-media] [--apply] [--confirm-remote ORIGIN]

Reads PRINT_IT_ADMIN_EMAIL and PRINT_IT_ADMIN_PASSWORD from the shell environment.
Default: authenticated dry-run against http://localhost:3002 with 100 products.
Arabic localization updates only titles and descriptions of existing seed products.
Media repair checks all managed products unless --count selects a smaller prefix.`;

export function options(args) {
  const { values } = parseArgs({
    args,
    options: {
      count: { type: 'string' },
      'base-url': { type: 'string', default: 'http://localhost:3002' },
      'localize-arabic': { type: 'boolean' },
      'repair-media': { type: 'boolean' },
      apply: { type: 'boolean' },
      'confirm-remote': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return { help: true };
  if (values.count !== undefined && !counts.includes(values.count)) {
    throw new Error('--count must be 20, 50, 100 or 200');
  }
  if (values['localize-arabic'] && values['repair-media']) {
    throw new Error('Run --localize-arabic and --repair-media separately');
  }
  const target = targetOrigin(values['base-url']);
  if (
    values.apply &&
    !target.local &&
    values['confirm-remote'] !== target.origin
  ) {
    throw new Error(`Remote writes require --confirm-remote ${target.origin}`);
  }
  return {
    ...target,
    count: Number(values.count ?? (values['repair-media'] ? 200 : 100)),
    apply: values.apply ?? false,
    localize: values['localize-arabic'] ?? false,
    repair: values['repair-media'] ?? false,
  };
}

export async function listProducts(http, firstRequestOptions) {
  const found = new Map();
  const limit = 100;
  let total;
  for (let page = 1; ; page++) {
    const result = await http.api(
      `/admin/products?page=${page}&limit=${limit}`,
      page === 1 ? firstRequestOptions : undefined,
    );
    total ??= Number(result.pagination.total);
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      Number(result.pagination.total) !== total ||
      result.pagination.page !== page ||
      result.pagination.limit !== limit ||
      !Array.isArray(result.data)
    ) {
      throw new Error(
        'Admin products pagination changed or returned an unexpected response. Rerun.',
      );
    }
    for (const product of result.data) {
      if (found.has(product.id))
        throw new Error('Catalog changed during pagination. Rerun.');
      found.set(product.id, product);
    }
    if (found.size >= total) {
      if (found.size !== total)
        throw new Error('Catalog changed during pagination. Rerun.');
      return [...found.values()];
    }
    if (result.data.length !== limit)
      throw new Error('Incomplete Admin product listing. Rerun.');
  }
}

function ownsProduct(product, definition) {
  return (
    product.title.endsWith(`[${definition.key}]`) &&
    product.description.split('\n').includes(definition.marker)
  );
}

function findExisting(definition, products) {
  const matches = products.filter(
    (product) =>
      product.title.endsWith(`[${definition.key}]`) ||
      product.description.split('\n').includes(definition.marker),
  );
  if (matches.length === 0) return undefined;
  if (matches.length === 1 && ownsProduct(matches[0], definition))
    return matches[0];
  throw new Error(
    `Ambiguous or unowned catalog identifier ${definition.key}. Review the matching records first.`,
  );
}

async function localizeArabic(http, plans, report) {
  for (const { definition, product } of plans) {
    if (!product) {
      report(`${definition.key}: absent; skipped`);
      continue;
    }
    const { title, description } = definition;
    if (product.title === title && product.description === description)
      continue;

    report(`${definition.key}: update title and description to Arabic`);
    if (!http.apply) continue;

    const path = `/admin/products/${encodeURIComponent(product.id)}`;
    const current = await http.api(path);
    if (current.id !== product.id || !ownsProduct(current, definition)) {
      throw new Error(
        `Product ownership changed for ${definition.key}. Rerun.`,
      );
    }
    if (current.title === title && current.description === description)
      continue;
    if (
      current.title !== product.title ||
      current.description !== product.description
    ) {
      throw new Error(`Product copy changed for ${definition.key}. Rerun.`);
    }
    const updated = await http.api(path, {
      method: 'PATCH',
      json: { title, description },
    });
    if (
      updated.id !== product.id ||
      updated.title !== title ||
      updated.description !== description
    ) {
      throw new Error(
        `Could not verify Arabic copy for ${definition.key}. Rerun.`,
      );
    }
  }
}

function missingVariants(definition, product, skuOwners) {
  return definition.variants.filter((variant) => {
    const owner = skuOwners.get(variant.sku);
    if (owner && owner !== product?.id) {
      throw new Error(`SKU ${variant.sku} is already used by another product`);
    }
    const current = product?.variants.find(
      (entry) => entry.sku === variant.sku,
    );
    if (current) {
      if (combination(current) !== combination(variant)) {
        throw new Error(
          `SKU ${variant.sku} has an unexpected material or color`,
        );
      }
      return false;
    }
    if (
      product?.variants.some(
        (entry) => combination(entry) === combination(variant),
      )
    ) {
      throw new Error(
        `A different SKU uses the planned specification for ${variant.sku}`,
      );
    }
    return true;
  });
}

function pickCategory(definition, categories) {
  const { name, slug, reuse } = definition;
  const existing =
    categories.find(
      (category) => category.isActive && category.slug === slug,
    ) ??
    categories.find(
      (category) =>
        category.isActive &&
        (reuse.includes(category.slug) ||
          category.name.toLowerCase() === name.toLowerCase()),
    );
  if (!existing && categories.some((category) => category.slug === slug)) {
    throw new Error(
      `Demo category ${slug} is inactive. Select an active matching category before retrying.`,
    );
  }
  return existing;
}

async function upload(http, definition, product, asset, sortOrder) {
  const form = new FormData();
  form.set(
    'image',
    new Blob([asset.bytes], { type: 'image/webp' }),
    asset.filename,
  );
  form.set('altText', definition.altText);
  if (sortOrder !== undefined) form.set('sortOrder', String(sortOrder));
  const image = await http.api(`/admin/products/${product.id}/images`, {
    method: 'POST',
    form,
  });
  if (
    image.altText !== definition.altText ||
    (await http.imageState(image, asset, !product.isActive)) !== 'working'
  ) {
    throw new Error(
      `Uploaded image for ${definition.key} could not be verified. Rerun to inspect it.`,
    );
  }
  return image;
}

async function seed(http, plans, assets, categories, report) {
  const plannedCategories = new Set();
  for (const { definition, product } of plans) {
    if (product) continue;
    if (
      pickCategory(definition.category, categories) ||
      plannedCategories.has(definition.category.slug)
    )
      continue;
    plannedCategories.add(definition.category.slug);
    report(`Create category ${definition.category.slug}`);
  }
  for (const { definition, product: existing, variants } of plans) {
    let product = existing;
    const asset = assets.get(definition.family);
    const managed =
      product?.images.filter((image) => image.altText === definition.altText) ??
      [];
    let hasImage = false;
    for (const image of managed) {
      if (
        (await http.imageState(image, asset, !product.isActive)) === 'working'
      )
        hasImage = true;
    }

    const needsImage = managed.length === 0;
    const activeVariant =
      variants.length > 0 ||
      product?.variants.some((variant) => variant.isActive);
    const publish =
      !product?.isActive && (hasImage || needsImage) && activeVariant;
    if (managed.length && !hasImage)
      report(`${definition.key}: missing media; use --repair-media`);
    if (!product || variants.length || needsImage || publish) {
      report(
        `${definition.key}: ${product ? 'resume' : 'create draft'}, add ${variants.length} variant(s)${needsImage ? ', upload image' : ''}${publish ? ', publish' : ''}`,
      );
    }
    if (!http.apply) continue;

    if (!product) {
      let category = pickCategory(definition.category, categories);
      if (!category) {
        const { name, slug } = definition.category;
        category = await http.api('/admin/categories', {
          method: 'POST',
          json: { name, slug },
        });
        categories.push(category);
      }
      const { title, description } = definition;
      product = await http.api('/admin/products', {
        method: 'POST',
        json: { title, description, categoryId: category.id },
      });
    }

    const path = `/admin/products/${product.id}`;
    for (const variant of variants) {
      await http.api(`${path}/variants`, { method: 'POST', json: variant });
    }
    if (needsImage) await upload(http, definition, product, asset);
    if (publish)
      await http.api(path, { method: 'PATCH', json: { isActive: true } });
  }
}

async function repair(http, plans, assets, report) {
  for (const { definition, product } of plans) {
    if (!product) continue;
    const asset = assets.get(definition.family);
    const managed = product.images.filter(
      (image) => image.altText === definition.altText,
    );
    const missing = [];
    let working;
    for (const image of managed) {
      if (
        (await http.imageState(image, asset, !product.isActive)) === 'missing'
      )
        missing.push(image);
      else working = image;
    }
    if (working && missing.length === 0) continue;
    report(
      `${definition.key}: ${working ? 'reuse verified image' : 'upload and verify replacement'}; remove ${missing.length} stale seed image record(s)`,
    );
    if (!http.apply) continue;

    if (!working) {
      working = await upload(
        http,
        definition,
        product,
        asset,
        missing[0]?.sortOrder,
      );
      report(`${definition.key}: replacement verified with a new storage key`);
    }
    for (const stale of missing) {
      if (working.id === stale.id || working.url === stale.url) {
        throw new Error(
          'Replacement image did not receive a distinct storage key',
        );
      }
      const path = `/admin/products/${product.id}`;
      const current = await http.api(path);
      if (!ownsProduct(current, definition))
        throw new Error(`Product ownership changed for ${definition.key}`);
      const currentStale = current.images.find(
        (image) => image.id === stale.id,
      );
      if (!currentStale) continue;
      const currentWorking = current.images.find(
        (image) => image.id === working.id,
      );
      if (
        currentStale.altText !== definition.altText ||
        currentStale.url !== stale.url ||
        currentWorking?.altText !== definition.altText ||
        currentWorking.url !== working.url
      ) {
        throw new Error(
          `Image metadata changed for ${definition.key}. Rerun to inspect it.`,
        );
      }
      if (
        (await http.imageState(currentStale, asset, !current.isActive)) !==
        'missing'
      )
        continue;
      if (
        (await http.imageState(currentWorking, asset, !current.isActive)) !==
        'working'
      ) {
        throw new Error(
          `Verified replacement disappeared for ${definition.key}`,
        );
      }
      await http.api(`${path}/images/${stale.id}`, { method: 'DELETE' });
    }
  }
}

export async function run(args, env, report = console.log) {
  const settings = options(args);
  if (settings.help) return report(usage);
  const { PRINT_IT_ADMIN_EMAIL: email, PRINT_IT_ADMIN_PASSWORD: password } =
    env;
  if (!email || !password)
    throw new Error(
      'Set PRINT_IT_ADMIN_EMAIL and PRINT_IT_ADMIN_PASSWORD in the shell environment',
    );

  const definitions = catalog(settings.count);
  const assets = settings.localize ? undefined : await loadAssets(definitions);
  const action = settings.localize
    ? 'Arabic localization'
    : settings.repair
      ? 'media repair'
      : 'catalog seed';
  report(
    `${settings.apply ? 'Apply' : 'Dry-run'} ${action} on ${settings.origin}`,
  );
  const http = new CatalogHttp({ ...settings, report });
  await http.login(email, password);
  const products = await listProducts(http);
  const plans = definitions.map((definition) => ({
    definition,
    product: findExisting(definition, products),
  }));
  if (settings.localize) {
    await localizeArabic(http, plans, report);
  } else if (settings.repair) {
    await repair(http, plans, assets, report);
  } else {
    const skuOwners = new Map(
      products.flatMap((product) =>
        product.variants.map((variant) => [variant.sku, product.id]),
      ),
    );
    for (const plan of plans)
      plan.variants = missingVariants(plan.definition, plan.product, skuOwners);
    const { data: categories } = await http.api('/admin/categories');
    await seed(http, plans, assets, categories, report);
  }
  report(
    `Finished. Inspected ${products.length} existing products across the catalog and evaluated ${definitions.length} demo identifiers.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  run(process.argv.slice(2), process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
