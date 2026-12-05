import { Client } from 'pg';
import { migrate, migrationsFingerprint } from '../../src/core/database/migrator';

export function adminUrl(): string {
  return process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://liwa:liwa_dev_password@127.0.0.1:5544/postgres';
}

export function urlFor(dbName: string): string {
  const u = new URL(adminUrl());
  u.pathname = `/${dbName}`;
  return u.toString();
}

async function withAdmin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: adminUrl() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

export function templateName(): string {
  return `liwa_test_tpl_${migrationsFingerprint()}`;
}

/** Ensures a migrated template database for the current migration set exists (safe under parallel runs). */
export async function ensureTemplate(): Promise<string> {
  const tpl = templateName();
  await withAdmin(async (c) => {
    const exists = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [tpl]);
    if (exists.rowCount) return;
    const build = `liwa_test_build_${process.pid}_${Date.now()}`;
    await c.query(`CREATE DATABASE "${build}"`);
    try {
      await migrate(urlFor(build));
      await c.query(`ALTER DATABASE "${build}" RENAME TO "${tpl}"`);
    } catch (err) {
      await c.query(`DROP DATABASE IF EXISTS "${build}" WITH (FORCE)`);
      const again = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [tpl]);
      if (!again.rowCount) throw err;
    }
  });
  // Drop stale per-file databases left by crashed runs (templates of other migration sets are kept:
  // parallel worktrees may be using them; remove manually with scripts/drop-test-dbs.mjs).
  await withAdmin(async (c) => {
    const rows = await c.query(`SELECT datname FROM pg_database WHERE datname LIKE 'liwa_t\\_%' OR datname LIKE 'liwa_test_tpl_%'`);
    const cutoff = Math.floor(Date.now() / 1000) - 3 * 3600;
    for (const { datname } of rows.rows as Array<{ datname: string }>) {
      const m = datname.match(/^liwa_t_(\d+)_/);
      const staleFile = m && Number(m[1]) < cutoff;
      if (staleFile) await c.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`).catch(() => undefined);
    }
  });
  return tpl;
}

export async function createTestDatabase(): Promise<string> {
  const tpl = templateName();
  const name = `liwa_t_${Math.floor(Date.now() / 1000)}_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      await withAdmin((c) => c.query(`CREATE DATABASE "${name}" TEMPLATE "${tpl}"`));
      return name;
    } catch (err) {
      if (attempt >= 20) throw err;
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 300));
    }
  }
}

export async function dropTestDatabase(name: string): Promise<void> {
  await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)).catch(() => undefined);
}
