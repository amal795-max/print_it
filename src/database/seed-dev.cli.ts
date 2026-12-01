import 'reflect-metadata';
import { configDotenv } from 'dotenv';
import { DevSeedRefusal, seedDevelopmentAccounts } from './seed-dev.js';

configDotenv({ override: false, quiet: true });

try {
  const created = await seedDevelopmentAccounts(process.env);
  console.log(`Development accounts ready. Created ${created} of 2 accounts.`);
} catch (error) {
  // Driver errors may contain account data or query parameters.
  console.error(
    error instanceof DevSeedRefusal
      ? error.message
      : 'Development seed failed. Check the local database connection and users schema.',
  );
  process.exitCode = 1;
}
