import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { Db } from '../database/db';
import { MetricsService } from '../observability/metrics.service';

export interface JobDefinition {
  /** Unique job name; also the advisory-lock key so only one process runs it at a time. */
  name: string;
  intervalMs: number;
  run(): Promise<void>;
}

function lockKey(name: string): number {
  let h = 0;
  for (const ch of name) h = (Math.imul(31, h) + ch.charCodeAt(0)) | 0;
  return h;
}

/**
 * Worker primitive (core/jobs). Features register periodic jobs (checkout expiry, reservation release)
 * in onModuleInit and own what the job does. Each run takes a pg advisory lock, so API + worker never
 * double-run the same job. `runNow` is used by tests and scripts for deterministic execution.
 */
@Injectable()
export class JobRegistry implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Jobs');
  private readonly jobs = new Map<string, JobDefinition>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly busy = new Set<string>();
  /** Tail of this process's run queue (see runNow). */
  private queue: Promise<unknown> = Promise.resolve();
  enabled = false;

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly metrics: MetricsService,
  ) {}

  register(job: JobDefinition): void {
    if (this.jobs.has(job.name)) throw new Error(`Duplicate job ${job.name}`);
    this.jobs.set(job.name, job);
  }

  names(): string[] {
    return [...this.jobs.keys()];
  }

  onApplicationBootstrap(): void {
    if (this.enabled || (process.env.LIWA_PROCESS !== 'worker' && this.config.env.RUN_JOBS_IN_API)) this.startAll();
  }

  startAll(): void {
    if (!this.config.env.EXTERNAL_EFFECTS_ENABLED) {
      // Restored/quarantined environment: jobs (expiry, refunds sync, deliveries, retention) wait for reconciliation.
      this.logger.warn('EXTERNAL_EFFECTS_ENABLED=false: background jobs are not started');
      return;
    }
    if (this.timers.length) return;
    for (const job of this.jobs.values()) {
      const t = setInterval(() => void this.runNow(job.name).catch(() => undefined), job.intervalMs);
      t.unref?.();
      this.timers.push(t);
    }
  }

  /**
   * Runs a job once under its advisory lock. Returns false when another process holds the lock.
   *
   * Runs in one process are serialized. A run holds its lock transaction (one pooled connection) while the job works
   * on others, so concurrent runs (every timer of the worker fires together at boot) could take every connection for
   * their locks and then wait forever for a second one, freezing the worker and its outbox dispatch.
   */
  async runNow(name: string): Promise<boolean> {
    const job = this.jobs.get(name);
    if (!job) throw new Error(`Unknown job ${name}`);
    if (this.busy.has(name)) return false;
    this.busy.add(name);
    const run = this.queue.then(() => this.runLocked(job));
    this.queue = run.catch(() => undefined);
    try {
      return await run;
    } finally {
      this.busy.delete(name);
    }
  }

  private async runLocked(job: JobDefinition): Promise<boolean> {
    const name = job.name;
    try {
      return await this.db.transaction(
        async () => {
          const [{ locked }] = await this.db.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS locked', [lockKey(name)]);
          if (!locked) return false;
          await this.db.detached(() => job.run());
          this.metrics.observeJob(name, true);
          return true;
        },
        { requiresNew: true },
      );
    } catch (err) {
      this.metrics.observeJob(name, false);
      this.logger.error(`job ${name} failed: ${(err as Error).message}`);
      throw err;
    }
  }

  onApplicationShutdown(): void {
    for (const t of this.timers) clearInterval(t);
  }
}
