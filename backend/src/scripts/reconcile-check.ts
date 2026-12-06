import { buildReconciliationReport } from '../core/ops/reconciliation-report';
import { loadDotEnv } from './load-env';

/**
 * `pnpm ops:reconcile [--json]` — read-only reconciliation of a (restored) database. Exit code 0 when every
 * invariant holds, 2 when one fails: release/restore scripts must not re-enable external effects on a non-zero exit.
 * Prints counts only (no personal data).
 */
async function main() {
  loadDotEnv();
  const url = process.env.RECONCILE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL (or RECONCILE_DATABASE_URL) is required');
  const report = await buildReconciliationReport(url);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`reconciliation ${report.ok ? 'OK' : 'FAILED'} at ${report.generatedAt}`);
    console.log(`totals: ${Object.entries(report.totals).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    for (const c of report.checks) {
      const mark = c.count === 0 ? 'ok  ' : c.severity === 'invariant' ? 'FAIL' : 'note';
      console.log(`  [${mark}] ${c.name}: ${c.count} — ${c.description}`);
    }
  }
  process.exit(report.ok ? 0 : 2);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
