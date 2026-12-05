import { AsyncLocalStorage } from 'node:async_hooks';
import { DataSource, QueryRunner } from 'typeorm';
import { IsolationLevel } from 'typeorm/driver/types/IsolationLevel';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

interface TxContext {
  runner: QueryRunner;
  afterCommit: Array<() => void | Promise<void>>;
}

export interface TxOptions {
  isolation?: IsolationLevel;
  /** Start an independent transaction even when called inside another one (outbox consumers, audit of failures). */
  requiresNew?: boolean;
}

/**
 * Explicit-SQL unit of work over the TypeORM DataSource (D-IMPL-01). Nested `transaction()` calls
 * join the ambient transaction via AsyncLocalStorage, so an application coordinator can invoke
 * exported services of other features inside one database transaction (09-SYSTEM-ARCHITECTURE §3).
 * All statements must be parameterized ($1..$n); never interpolate request values into SQL.
 */
export class Db {
  private readonly als = new AsyncLocalStorage<TxContext | null>();

  constructor(readonly dataSource: DataSource) {}

  inTransaction(): boolean {
    return !!this.als.getStore();
  }

  async exec(sql: string, params: unknown[] = []): Promise<{ rows: Row[]; rowCount: number }> {
    const ctx = this.als.getStore();
    if (ctx) return this.run(ctx.runner, sql, params);
    const runner = this.dataSource.createQueryRunner();
    try {
      return await this.run(runner, sql, params);
    } finally {
      await runner.release();
    }
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.exec(sql, params)).rows as T[];
  }

  async maybeOne<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    if (rows.length > 1) throw new Error('maybeOne: query returned more than one row');
    return rows[0] ?? null;
  }

  async one<T = Row>(sql: string, params: unknown[] = []): Promise<T> {
    const row = await this.maybeOne<T>(sql, params);
    if (!row) throw new Error('one: query returned no rows');
    return row;
  }

  async transaction<T>(fn: () => Promise<T>, opts: TxOptions = {}): Promise<T> {
    const current = this.als.getStore();
    if (current && !opts.requiresNew) return fn();
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    const ctx: TxContext = { runner, afterCommit: [] };
    try {
      await runner.startTransaction(opts.isolation ?? 'READ COMMITTED');
      const result = await this.als.run(ctx, fn);
      await runner.commitTransaction();
      for (const cb of ctx.afterCommit) {
        try {
          await cb();
        } catch {
          // after-commit hooks are best-effort hints (outbox wake-up, realtime nudges)
        }
      }
      return result;
    } catch (err) {
      if (runner.isTransactionActive) await runner.rollbackTransaction().catch(() => undefined);
      throw err;
    } finally {
      await runner.release();
    }
  }

  /** Run outside any ambient transaction (e.g. recording an audit/failure that must survive a rollback). */
  async detached<T>(fn: () => Promise<T>): Promise<T> {
    return this.als.run(null, fn);
  }

  /** Register a callback that runs after the ambient transaction commits (immediately if none). */
  afterCommit(cb: () => void | Promise<void>): void {
    const ctx = this.als.getStore();
    if (ctx) ctx.afterCommit.push(cb);
    else void Promise.resolve().then(cb).catch(() => undefined);
  }

  private async run(runner: QueryRunner, sql: string, params: unknown[]) {
    const result = await runner.query(sql, params, true);
    return { rows: (result.records ?? []) as Row[], rowCount: result.affected ?? (result.records?.length ?? 0) };
  }
}
