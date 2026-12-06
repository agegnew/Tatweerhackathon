import { Injectable } from '@nestjs/common';
import { Db } from '../database/db';

const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

interface Histogram {
  counts: number[];
  sum: number;
  count: number;
}

/**
 * In-process metrics (BE-037, 16-DEPLOYMENT §6) rendered in Prometheus text format. HTTP counters are per process;
 * operational gauges (outbox lag, dead letters, unresolved payments, reconciliation, privacy backlog, job health)
 * are read from PostgreSQL at scrape time, so every replica reports the same authoritative values.
 * Labels are route templates and status classes only — never ids, paths with secrets, or personal data.
 */
@Injectable()
export class MetricsService {
  private readonly requests = new Map<string, number>();
  private readonly latency = new Map<string, Histogram>();
  private readonly jobRuns = new Map<string, { ok: number; failed: number; lastSuccess: number | null }>();

  constructor(private readonly db: Db) {}

  observeRequest(method: string, route: string, status: number, seconds: number): void {
    const cls = `${Math.floor(status / 100)}xx`;
    const key = `${method}|${route}|${cls}`;
    this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
    const hk = `${method}|${route}`;
    const h = this.latency.get(hk) ?? { counts: BUCKETS.map(() => 0), sum: 0, count: 0 };
    BUCKETS.forEach((b, i) => {
      if (seconds <= b) h.counts[i] += 1;
    });
    h.sum += seconds;
    h.count += 1;
    this.latency.set(hk, h);
  }

  observeJob(name: string, ok: boolean): void {
    const j = this.jobRuns.get(name) ?? { ok: 0, failed: 0, lastSuccess: null };
    if (ok) {
      j.ok += 1;
      j.lastSuccess = Date.now() / 1000;
    } else j.failed += 1;
    this.jobRuns.set(name, j);
  }

  async render(): Promise<string> {
    const lines: string[] = [];
    const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

    lines.push('# HELP liwa_http_requests_total HTTP requests by route template and status class.', '# TYPE liwa_http_requests_total counter');
    for (const [key, n] of this.requests) {
      const [method, route, cls] = key.split('|');
      lines.push(`liwa_http_requests_total{method="${method}",route="${esc(route)}",status="${cls}"} ${n}`);
    }
    lines.push('# HELP liwa_http_request_duration_seconds HTTP latency.', '# TYPE liwa_http_request_duration_seconds histogram');
    for (const [key, h] of this.latency) {
      const [method, route] = key.split('|');
      const l = `method="${method}",route="${esc(route)}"`;
      BUCKETS.forEach((b, i) => lines.push(`liwa_http_request_duration_seconds_bucket{${l},le="${b}"} ${h.counts[i]}`));
      lines.push(`liwa_http_request_duration_seconds_bucket{${l},le="+Inf"} ${h.count}`);
      lines.push(`liwa_http_request_duration_seconds_sum{${l}} ${h.sum.toFixed(6)}`, `liwa_http_request_duration_seconds_count{${l}} ${h.count}`);
    }
    lines.push('# HELP liwa_job_runs_total Background job runs in this process.', '# TYPE liwa_job_runs_total counter');
    for (const [name, j] of this.jobRuns) {
      lines.push(`liwa_job_runs_total{job="${esc(name)}",result="ok"} ${j.ok}`, `liwa_job_runs_total{job="${esc(name)}",result="failed"} ${j.failed}`);
      if (j.lastSuccess) lines.push(`liwa_job_last_success_timestamp_seconds{job="${esc(name)}"} ${j.lastSuccess.toFixed(0)}`);
    }

    const g = await this.db.one(`
      SELECT
        (SELECT count(*) FROM outbox_events WHERE status = 'PENDING')::int AS outbox_pending,
        COALESCE((SELECT EXTRACT(EPOCH FROM now() - min(created_at)) FROM outbox_events WHERE status = 'PENDING'), 0)::float8 AS outbox_oldest_age,
        (SELECT count(*) FROM outbox_events WHERE status = 'DEAD_LETTER')::int AS outbox_dead,
        (SELECT count(*) FROM payment_attempts WHERE status IN ('CREATED','PENDING') AND provider <> 'manual'
            AND created_at < now() - interval '5 minutes')::int AS payments_unresolved,
        (SELECT count(*) FROM reconciliation_cases WHERE status NOT IN ('RESOLVED','CLOSED'))::int AS reconciliation_open,
        (SELECT count(*) FROM refunds WHERE status IN ('REQUESTED','PENDING') AND created_at < now() - interval '15 minutes')::int AS refunds_stuck,
        (SELECT count(*) FROM privacy_requests WHERE status IN ('REQUESTED','PROCESSING') AND attempt_count > 0)::int AS privacy_failing,
        (SELECT count(*) FROM privacy_requests WHERE status IN ('REQUESTED','PROCESSING'))::int AS privacy_open
    `);
    const gauge = (name: string, help: string, value: number) => lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${value}`);
    gauge('liwa_outbox_pending', 'Outbox events not yet published.', g.outbox_pending);
    gauge('liwa_outbox_oldest_pending_age_seconds', 'Age of the oldest pending outbox event (alert > 60).', Math.round(g.outbox_oldest_age));
    gauge('liwa_outbox_dead_letter', 'Outbox events that exhausted retries.', g.outbox_dead);
    gauge('liwa_payment_attempts_unresolved', 'Provider payment attempts unresolved for more than five minutes.', g.payments_unresolved);
    gauge('liwa_reconciliation_cases_open', 'Payment reconciliation cases awaiting an operator.', g.reconciliation_open);
    gauge('liwa_refunds_stuck', 'Refunds requested/pending for more than fifteen minutes.', g.refunds_stuck);
    gauge('liwa_privacy_requests_open', 'Open data-subject requests.', g.privacy_open);
    gauge('liwa_privacy_requests_failing', 'Open data-subject requests with failed processing attempts.', g.privacy_failing);
    return `${lines.join('\n')}\n`;
  }
}
