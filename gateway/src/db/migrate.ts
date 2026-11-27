import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { db, client } from './index.js';

export async function runMigrations() {
  console.log('[DB Migration] Starting migration...');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = path.resolve(__dirname, '../../drizzle');

  await migrate(db, { migrationsFolder });
  console.log('[DB Migration] Migrations applied successfully.');
}

// Direct execution
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations()
    .then(async () => {
      await client.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[DB Migration Error]:', err);
      await client.end();
      process.exit(1);
    });
}
