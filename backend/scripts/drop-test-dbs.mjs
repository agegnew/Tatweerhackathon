#!/usr/bin/env node
// Drops all disposable test databases (liwa_t_*, liwa_test_tpl_*, liwa_test_build_*). Local use only.
import pg from 'pg';
const url = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://liwa:liwa_dev_password@127.0.0.1:5544/postgres';
const c = new pg.Client({ connectionString: url });
await c.connect();
const { rows } = await c.query(`SELECT datname FROM pg_database WHERE datname LIKE 'liwa_t\_%' OR datname LIKE 'liwa_test_%'`);
for (const { datname } of rows) {
  await c.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
  console.log('dropped', datname);
}
await c.end();
