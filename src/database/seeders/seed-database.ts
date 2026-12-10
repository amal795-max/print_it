import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DataSource, type EntityManager } from 'typeorm';
import { RegisterDto } from '../../authentication/dto/register.dto.js';
import { hashUserPassword } from '../../users/user-password.js';
import { SeedRefusal, type SeedConfig } from './config.js';
import { assertConnectedTarget, assertSeedSchema } from './database-target.js';
import {
  assertLocalFilesystem,
  checkMediaDirectory,
  installMedia,
} from './local-media.js';
import {
  anchorEmail,
  day,
  historyDays,
  loadCatalog,
  recipeKey,
  seedId,
  SeedRecords,
  type Account,
} from './records.js';
import { Batch, type BatchMode, type Totals } from './write-batch.js';
import { catalogOrder, customRequest } from './workflows.js';

type Role = 'CUSTOMER' | 'ADMIN';
type AccountRow = Account & { email: string; role: Role; is_verified: boolean };

async function demoAccounts(
  manager: EntityManager,
  config: SeedConfig,
  env: NodeJS.ProcessEnv,
  created: Date,
) {
  const existing = await manager.query<AccountRow[]>(
    `SELECT id, full_name, phone,
    lower(btrim(email)) AS email, role, is_verified FROM users
    WHERE lower(btrim(email)) = ANY($1::text[])`,
    [Object.values(config.emails)],
  );
  const accounts = {} as Record<Role, Account>;
  const pending: {
    role: Role;
    account: Account;
    email: string;
    password: string;
  }[] = [];
  for (const role of ['CUSTOMER', 'ADMIN'] as const) {
    const email = config.emails[role];
    const user = existing.find((row) => row.email === email);
    if (user) {
      if (user.role !== role || !user.is_verified) {
        throw new SeedRefusal(
          `The configured demo ${role} must already have the expected role and be verified.`,
        );
      }
      accounts[role] = user;
      continue;
    }
    const prefix = `DEV_SEED_${role}`;
    const input = plainToInstance(RegisterDto, {
      email,
      password: env[`${prefix}_PASSWORD`],
      fullName: env[`${prefix}_FULL_NAME`]?.trim(),
      phone: env[`${prefix}_PHONE`]?.trim(),
    });
    if (validateSync(input).length) {
      throw new SeedRefusal(
        `To create the missing demo ${role}, configure valid ${prefix}_FULL_NAME, ${prefix}_PHONE and ${prefix}_PASSWORD.`,
      );
    }
    const account = {
      id: seedId(config.database, 'demo-account', role),
      full_name: input.fullName,
      phone: input.phone,
    };
    accounts[role] = account;
    pending.push({ role, account, email, password: input.password });
  }
  if (accounts.CUSTOMER.phone === accounts.ADMIN.phone)
    throw new SeedRefusal('Demo accounts require distinct phones.');
  return {
    ...accounts,
    missing: pending.length,
    async insert() {
      const batch = new Batch();
      for (const { role, account, email, password } of pending) {
        batch.add('users', {
          ...account,
          email,
          role,
          is_verified: true,
          password_hash: await hashUserPassword(password),
          created_at: created,
          updated_at: created,
        });
      }
      await batch.flush(manager, 'insert', {}, config.batchSize);
    },
  };
}

export async function seedDatabase(
  config: SeedConfig,
  env: NodeJS.ProcessEnv,
  mediaRoot = process.cwd(),
) {
  const started = performance.now();
  const productDirectory = join(mediaRoot, '.product-image-uploads');
  const attachmentDirectory = join(mediaRoot, '.custom-request-uploads');
  await assertLocalFilesystem(mediaRoot);
  await checkMediaDirectory(productDirectory);
  await checkMediaDirectory(attachmentDirectory);
  if (config.postgres.host!.startsWith('/'))
    await assertLocalFilesystem(config.postgres.host!);
  const catalog = await loadCatalog();
  const dataSource = await new DataSource(config.postgres).initialize();
  try {
    const result = await dataSource.transaction(async (manager) => {
      if (!config.apply) await manager.query('SET TRANSACTION READ ONLY');
      await assertConnectedTarget(manager, config);
      await assertSeedSchema(manager, config.apply);
      const [anchor] = await manager.query<
        { email: string; created_at: Date }[]
      >('SELECT email, created_at FROM users WHERE id = $1', [
        seedId(config.database, 'customer', 0),
      ]);
      const asOf = anchor
        ? anchor.created_at.getTime() + historyDays * day
        : Date.now();
      const accounts = await demoAccounts(
        manager,
        config,
        env,
        new Date(asOf - historyDays * day),
      );
      if (
        anchor &&
        (accounts.missing ||
          anchor.email !==
            anchorEmail(recipeKey(config, accounts.CUSTOMER, accounts.ADMIN)))
      ) {
        throw new SeedRefusal(
          'An existing seed identity belongs to a different seed recipe or configuration. Use the original configuration and seeder version or a fresh local database.',
        );
      }
      const mode: BatchMode = config.apply
        ? anchor
          ? 'verify'
          : 'insert'
        : 'plan';
      if (mode === 'insert') await accounts.insert();
      const records = new SeedRecords(
        config,
        catalog,
        asOf,
        accounts.CUSTOMER,
        accounts.ADMIN,
      );
      const totals: Totals = {};
      const passwordHash =
        mode === 'insert'
          ? await hashUserPassword(randomBytes(32).toString('hex'))
          : '';
      const { batchSize, counts } = config;
      await batches(catalog.categories.length, (batch, index) =>
        batch.add('categories', records.category(catalog.categories[index])),
      );
      await batches(counts.products, (batch, index) => {
        const product = records.product(index);
        batch.add('products', product.row);
        for (const [
          option,
          definition,
        ] of product.definition.variants.entries()) {
          if (definition.fulfillmentMode !== 'IN_STOCK') continue;
          batch.add(
            'product_variants',
            records.variant(index, option, product),
          );
        }
        batch.add('product_images', records.productImage(index, product));
      });
      await batches(counts.customers, (batch, index) => {
        batch.add('users', records.user(index, passwordHash));
        addFavorites(
          batch,
          records.synthetic(index).id,
          index,
          1 + (index % 4),
        );
        if (index === 0) addFavorites(batch, accounts.CUSTOMER.id, 0, 7);
      });
      await batches(counts.requests, (batch, index) =>
        customRequest(records, batch, index),
      );
      await batches(counts.orders, (batch, index) =>
        catalogOrder(records, batch, index),
      );
      const media = config.apply
        ? {
            products: await installMedia(
              productDirectory,
              records.productMedia(),
            ),
            attachments: counts.requests
              ? await installMedia(attachmentDirectory, records.requestMedia())
              : { available: 0, created: 0 },
          }
        : undefined;
      return {
        mode,
        totals,
        media,
        demoAccountsToCreate: accounts.missing,
      };

      async function batches(
        count: number,
        generate: (batch: Batch, index: number) => void,
      ) {
        for (let start = 0; start < count; start += batchSize) {
          const batch = new Batch();
          for (
            let index = start;
            index < Math.min(start + batchSize, count);
            index++
          )
            generate(batch, index);
          await batch.flush(manager, mode, totals, batchSize);
        }
      }

      function addFavorites(
        batch: Batch,
        userId: string,
        index: number,
        count: number,
      ) {
        const first = records.random('favorite', index, counts.products);
        const created = new Date(records.historical('favorite-date', index));
        for (
          let offset = 0;
          offset < Math.min(counts.products, count);
          offset++
        ) {
          const product = records.product((first + offset) % counts.products);
          if (product.row.is_active)
            batch.add('user_favorite_products', {
              user_id: userId,
              product_id: product.row.id,
              created_at: created,
            });
        }
      }
    });
    return { ...result, durationMs: Math.round(performance.now() - started) };
  } finally {
    await dataSource.destroy();
  }
}
