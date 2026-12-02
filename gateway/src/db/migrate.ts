import fs from 'node:fs';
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

export async function rollbackMigration(tag = '0001_speaker_model') {
  console.log(`[DB Migration] Rolling back ${tag}...`);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const downPath = path.resolve(__dirname, `../../drizzle/${tag}.down.sql`);
  const sql = fs.readFileSync(downPath, 'utf-8');

  const statements = sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of statements) {
    await client.unsafe(stmt);
  }

  // Remove the Drizzle migration record if __drizzle_migrations exists so up can re-run cleanly
  try {
    await client.unsafe(
      `DELETE FROM drizzle.__drizzle_migrations WHERE hash = (SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1)`
    );
  } catch {
    // Ignore if drizzle schema/table doesn't exist
  }

  console.log(`[DB Migration] Rolled back ${tag} successfully.`);
}

// Direct execution
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const isDown = process.argv.includes('--down');
  const action = isDown ? rollbackMigration() : runMigrations();

  action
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
