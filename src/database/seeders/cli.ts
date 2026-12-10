import 'reflect-metadata';
import { configDotenv } from 'dotenv';
import { QueryFailedError } from 'typeorm';
import { parseSeedConfig, SeedRefusal, usage } from './config.js';
import { seedDatabase } from './seed-database.js';

configDotenv({ override: false, quiet: true });

try {
  const config = parseSeedConfig(process.argv.slice(2), process.env);
  if (!config) {
    console.log(usage);
  } else {
    console.log(
      `Database ${config.database} | ${config.profile} | seed ${config.seed} | ${config.apply ? 'apply requested' : 'dry run'}`,
    );
    const result = await seedDatabase(config, process.env);
    const action = {
      plan: 'Planned',
      insert: 'Inserted and verified',
      verify: 'Verified existing seed',
    }[result.mode];
    console.log(`${action} in ${result.durationMs} ms.`);
    console.table(result.totals);
    if (result.demoAccountsToCreate) {
      console.log(
        `${result.demoAccountsToCreate} missing demo accounts ${result.mode === 'plan' ? 'would be created' : 'created'} in addition to synthetic users.`,
      );
    }
    if (result.media) {
      console.log(
        `Local media available (${result.media.products.created} catalog files and ${result.media.attachments.created} request files added).`,
      );
      console.table(result.media);
    }
  }
} catch (error) {
  // Driver messages and parameters can contain local credentials or account data.
  let message =
    'Database seed failed. Check the local connection, migrated schema, and media directory permissions.';
  if (error instanceof SeedRefusal) message = error.message;
  if (error instanceof QueryFailedError) {
    const { code, constraint } = error.driverError as {
      code?: string;
      constraint?: string;
    };
    if (code && /^[0-9A-Z]{5}$/.test(code))
      message += ` PostgreSQL code ${code}.`;
    if (constraint && /^[a-z0-9_]+$/i.test(constraint))
      message += ` Constraint ${constraint}.`;
  }
  console.error(message);
  process.exitCode = 1;
}
