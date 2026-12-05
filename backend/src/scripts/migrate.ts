import { migrate } from '../core/database/migrator';
import { loadDotEnv } from './load-env';

async function main() {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const applied = await migrate(url, (m) => console.log(m));
  console.log(applied.length ? `applied ${applied.length} migration(s)` : 'database schema is up to date');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
