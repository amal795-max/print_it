import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { CatalogHttp, targetOrigin } from './catalog-http.mjs';
import { listProducts } from './seed-catalog.mjs';
import { combination } from './catalog-data.mjs';
import { categories, productId, products } from './catalog-v2/data.mjs';
import { loadAssets } from './catalog-v2/assets.mjs';

const capability = ['X-Catalog-Product-Idempotency', 'uuid-v8'];
const usage = `Usage: npm run seed:catalog:v2 -- [--base-url ORIGIN] [--apply] [--confirm-remote ORIGIN]
       npm run seed:catalog:v2 -- --validate

Reads PRINT_IT_ADMIN_EMAIL and PRINT_IT_ADMIN_PASSWORD from the shell environment.
Default: authenticated dry-run against http://localhost:3002.
--validate checks all local data and images without contacting the backend.`;

export function options(args) {
  const { values } = parseArgs({
    args,
    options: {
      'base-url': { type: 'string' },
      apply: { type: 'boolean' },
      'confirm-remote': { type: 'string' },
      validate: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return { help: true };
  if (
    values.validate &&
    (values.apply || values['confirm-remote'] || values['base-url'])
  )
    throw new Error('--validate is a standalone offline check');
  const target = targetOrigin(values['base-url'] ?? 'http://localhost:3002');
  if (
    values.apply &&
    !target.local &&
    values['confirm-remote'] !== target.origin
  )
    throw new Error(`Remote writes require --confirm-remote ${target.origin}`);
  return {
    ...target,
    apply: values.apply ?? false,
    validate: values.validate ?? false,
  };
}

function unique(values, count, label) {
  if (new Set(values).size !== count)
    throw new Error(`Duplicate or missing ${label}`);
}

export function validateDefinitions() {
  unique(
    categories.map(({ slug }) => slug),
    9,
    'category slugs',
  );
  unique(
    categories.map(({ name }) => name),
    9,
    'category names',
  );
  unique(
    products.map(({ key }) => key),
    100,
    'product keys',
  );
  unique(
    products.map(({ key }) => productId(key)),
    100,
    'product IDs',
  );
  unique(
    products.map(({ title }) => title),
    100,
    'product titles',
  );
  unique(
    products.map(({ description }) => description),
    100,
    'product descriptions',
  );
  const variants = products.flatMap((product) => product.variants);
  unique(
    variants.map(({ sku }) => sku),
    200,
    'variant SKUs',
  );
  for (const { key, title, description, categorySlug, variants } of products) {
    if (
      !categories.some(({ slug }) => slug === categorySlug) ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) ||
      !/\p{Script=Arabic}/u.test(title) ||
      !/\p{Script=Arabic}/u.test(description) ||
      title.length < 3 ||
      title.length > 180 ||
      description.length < 10 ||
      title.includes(key) ||
      description.includes(key) ||
      !variants.some(({ fulfillmentMode }) => fulfillmentMode === 'IN_STOCK')
    )
      throw new Error(`Invalid catalog definition for ${key}`);
    unique(
      variants.map(combination),
      variants.length,
      `specifications for ${key}`,
    );
    for (const variant of variants) {
      const {
        price,
        unitCost,
        stockQuantity,
        fulfillmentMode,
        estimatedProductionDays,
      } = variant;
      const validFulfillment =
        (fulfillmentMode === 'IN_STOCK' &&
          Number.isInteger(stockQuantity) &&
          stockQuantity > 0 &&
          estimatedProductionDays === undefined) ||
        (fulfillmentMode === 'MADE_TO_ORDER' &&
          stockQuantity === 0 &&
          Number.isInteger(estimatedProductionDays) &&
          estimatedProductionDays > 0);
      if (
        !validFulfillment ||
        ![price, unitCost].every((value) =>
          /^[1-9]\d{0,9}\.\d{2}$/.test(value),
        ) ||
        Number(unitCost) >= Number(price)
      )
        throw new Error(`Invalid variant economics or fulfillment for ${key}`);
    }
  }
}

function categoryMatches(definition, existing) {
  const matches = existing.filter(
    ({ slug, name }) => slug === definition.slug || name === definition.name,
  );
  if (matches.length === 0) return undefined;
  if (
    matches.length === 1 &&
    matches[0].isActive &&
    matches[0].slug === definition.slug &&
    matches[0].name === definition.name
  )
    return matches[0];
  throw new Error(`Ambiguous or inactive category for ${definition.slug}`);
}

function planProducts(existing, foundCategories) {
  const byId = new Map(existing.map((product) => [product.id, product]));
  const skuOwners = new Map();
  for (const product of existing) {
    for (const { sku } of product.variants) {
      if (!skuOwners.has(sku)) skuOwners.set(sku, []);
      skuOwners.get(sku).push(product.id);
    }
  }

  return products.map((definition) => {
    const { key, title, categorySlug } = definition;
    const id = productId(key);
    const current = byId.get(id);
    const category = foundCategories.get(categorySlug);
    if (
      existing.some((entry) => entry.id !== id && entry.title === title) ||
      (current && (!category || current.categoryId !== category.id))
    )
      throw new Error(
        `Ambiguous catalog product ${key}. Review the selected records.`,
      );

    const variants = [];
    for (const variant of definition.variants) {
      const owners = skuOwners.get(variant.sku) ?? [];
      if (owners.length && (owners.length !== 1 || owners[0] !== id))
        throw new Error(`Conflicting SKU for ${key}: ${variant.sku}`);
      const match = current?.variants.find(
        (entry) => entry.sku === variant.sku,
      );
      if (match) {
        if (
          combination(match) !== combination(variant) ||
          match.fulfillmentMode !== variant.fulfillmentMode
        )
          throw new Error(
            `Conflicting variant specification for ${key}: ${variant.sku}`,
          );
      } else if (variant.fulfillmentMode === 'IN_STOCK') {
        if (
          current?.variants.some(
            (entry) => combination(entry) === combination(variant),
          )
        )
          throw new Error(
            `Another SKU uses the planned specification for ${key}`,
          );
        variants.push(variant);
      }
    }
    return { definition, id, current, variants };
  });
}

async function inspectImages(http, plans, assets) {
  for (const { definition, current } of plans) {
    if (!current?.images.length) continue;
    const [image] = current.images;
    if (current.images.length > 1)
      throw new Error(`Ambiguous image records for ${definition.key}`);
    if (
      (await http.imageState(
        image,
        assets.get(definition.key),
        !current.isActive,
      )) !== 'working'
    )
      throw new Error(
        `Image record for ${definition.key} points to missing storage. Review it before rerunning.`,
      );
  }
}

async function applyPlan(http, plans, foundCategories, assets, report) {
  for (const { definition, id, current, variants } of plans) {
    const { key, title, description, categorySlug } = definition;
    const upload = !current?.images.length;
    const readyVariant =
      variants.length || current?.variants.some(({ isActive }) => isActive);
    const publish = !current?.isActive && Boolean(readyVariant);
    if (current && !upload && !variants.length && !publish) continue;
    report(
      `${key}: ${current ? 'resume' : 'create draft'}, add ${variants.length} variant(s)${upload ? ', upload image' : ''}${publish ? ', publish' : ''}`,
    );
    if (!http.apply) continue;

    if (!current) {
      const category = foundCategories.get(categorySlug);
      const created = await http.api('/admin/products', {
        method: 'POST',
        idempotencyKey: id,
        json: { title, description, categoryId: category.id },
      });
      if (
        created.id !== id ||
        created.categoryId !== category.id ||
        created.isActive ||
        created.images.length ||
        created.variants.length
      )
        throw new Error(`Draft changed for ${key}. Rerun to inspect it.`);
    }

    const path = `/admin/products/${id}`;
    for (const variant of variants) {
      await http.api(`${path}/variants`, { method: 'POST', json: variant });
    }
    if (upload) {
      const asset = assets.get(key);
      const form = new FormData();
      form.set(
        'image',
        new Blob([asset.bytes], { type: 'image/webp' }),
        'product.webp',
      );
      form.set('altText', title);
      form.set('sortOrder', '0');
      const image = await http.api(`${path}/images`, { method: 'POST', form });
      if (
        image.altText !== title ||
        (await http.imageState(image, asset, !current?.isActive)) !== 'working'
      )
        throw new Error(`Could not verify uploaded image for ${key}`);
    }
    if (publish) {
      const published = await http.api(path, {
        method: 'PATCH',
        json: { isActive: true },
      });
      if (published.id !== id || !published.isActive)
        throw new Error(`Could not verify publication for ${key}`);
    }
  }
}

export async function run(args, env, report = console.log) {
  const settings = options(args);
  if (settings.help) return report(usage);
  validateDefinitions();
  const assets = await loadAssets(products);
  const variants = products.flatMap((product) => product.variants);
  const deferred = variants.filter(
    ({ fulfillmentMode }) => fulfillmentMode === 'MADE_TO_ORDER',
  ).length;
  const photos = [...assets.values()].filter(
    ({ kind }) => kind === 'licensed-photo',
  ).length;
  const bytes = [...assets.values()].reduce(
    (sum, asset) => sum + asset.bytes.length,
    0,
  );
  report(
    `${products.length} products, ${categories.length} categories, ${variants.length} variants (${variants.length - deferred} importable IN_STOCK, ${deferred} deferred MADE_TO_ORDER), ${assets.size} verified WebPs (${photos} licensed photos, ${assets.size - photos} original illustrations), ${bytes} bytes.`,
  );
  if (settings.validate) return;

  const { PRINT_IT_ADMIN_EMAIL: email, PRINT_IT_ADMIN_PASSWORD: password } =
    env;
  if (!email || !password)
    throw new Error(
      'Set PRINT_IT_ADMIN_EMAIL and PRINT_IT_ADMIN_PASSWORD in the shell environment',
    );
  report(
    `${settings.apply ? 'Apply' : 'Dry-run'} catalog V2 on ${settings.origin}`,
  );
  const http = new CatalogHttp({ ...settings, report });
  await http.login(email, password);
  const existing = await listProducts(http, { requireHeader: capability });
  const { data } = await http.api('/admin/categories');
  const foundCategories = new Map(
    categories.map((category) => [
      category.slug,
      categoryMatches(category, data),
    ]),
  );
  const plans = planProducts(existing, foundCategories);
  await inspectImages(http, plans, assets);

  for (const definition of categories) {
    if (foundCategories.get(definition.slug)) continue;
    report(`Create category ${definition.slug}`);
    if (http.apply) {
      const created = await http.api('/admin/categories', {
        method: 'POST',
        json: definition,
      });
      foundCategories.set(
        definition.slug,
        categoryMatches(definition, [created]),
      );
    }
  }
  await applyPlan(http, plans, foundCategories, assets, report);
  report(`Finished. Inspected ${existing.length} existing products.`);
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
