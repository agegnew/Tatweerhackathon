import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { CryptoService } from '../../core/security/crypto.service';

const RETENTION_HOURS = 24;

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

export interface IdempotentReplay {
  status: number;
  body: unknown;
}

/**
 * Idempotency-Key handling for operations that call the payment provider (createPaymentAttempt, recheckPayment).
 * The global `@Idempotent` interceptor wraps the whole handler in one transaction, which would hold a database
 * transaction across the provider network call (forbidden by 06-AIRPAY §5). These operations instead claim the
 * same `idempotency_records` row in a short transaction, perform the provider call outside any transaction, and
 * complete the record together with the resulting state change. Same key + same payload → same result; same key +
 * different payload → 409 IDEMPOTENCY_CONFLICT; a failure before completion leaves the key retryable.
 */
@Injectable()
export class ProviderCallIdempotency {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
  ) {}

  requireKey(key: string | undefined): string {
    if (!key || key.length < 8 || key.length > 128 || !/^[\x21-\x7e]+$/.test(key)) {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header (8-128 visible characters) is required');
    }
    return key;
  }

  requestHash(method: string, path: string, body: unknown): string {
    return this.crypto.sha256Hex(canonical({ m: method, p: path, b: body ?? null, q: {} }));
  }

  /** Must run inside a transaction. Returns the stored response of a completed identical request, else null. */
  async claim(scope: string, operation: string, key: string, requestHash: string): Promise<IdempotentReplay | null> {
    if (!this.db.inTransaction()) throw new Error('claim must run inside a transaction');
    const inserted = await this.db.query(
      `INSERT INTO idempotency_records(actor_scope, operation, key, request_hash, status, expires_at)
       VALUES ($1,$2,$3,$4,'PROCESSING', now() + make_interval(hours => $5))
       ON CONFLICT (actor_scope, operation, key) DO NOTHING RETURNING id`,
      [scope, operation, key, requestHash, RETENTION_HOURS],
    );
    if (inserted.length) return null;
    const existing = await this.db.one(
      `SELECT id, request_hash, status, response_status, response_body, expires_at
         FROM idempotency_records WHERE actor_scope = $1 AND operation = $2 AND key = $3 FOR UPDATE`,
      [scope, operation, key],
    );
    const live = new Date(existing.expires_at).getTime() > Date.now();
    if (live && existing.request_hash !== requestHash) {
      throw Errors.conflict('IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used with a different request');
    }
    if (live && existing.status === 'COMPLETED') return { status: existing.response_status, body: existing.response_body };
    if (!live) {
      await this.db.exec(
        `UPDATE idempotency_records SET request_hash = $2, status = 'PROCESSING', response_status = NULL, response_body = NULL,
                response_body_encrypted = NULL, expires_at = now() + make_interval(hours => $3), updated_at = now() WHERE id = $1`,
        [existing.id, requestHash, RETENTION_HOURS],
      );
    }
    return null; // PROCESSING by an earlier interrupted attempt: resume under the same durable identities
  }

  /** Stores the final response with the state change (same transaction). Bodies here never contain secrets. */
  async complete(scope: string, operation: string, key: string, status: number, body: unknown): Promise<void> {
    await this.db.exec(
      `UPDATE idempotency_records SET status = 'COMPLETED', response_status = $4, response_body = $5, updated_at = now()
        WHERE actor_scope = $1 AND operation = $2 AND key = $3`,
      [scope, operation, key, status, JSON.stringify(body ?? null)],
    );
  }

  /** Forgets an unfinished claim so the same key can be retried after a business-rule rejection. */
  async release(scope: string, operation: string, key: string): Promise<void> {
    await this.db.exec(`DELETE FROM idempotency_records WHERE actor_scope = $1 AND operation = $2 AND key = $3 AND status = 'PROCESSING'`, [
      scope,
      operation,
      key,
    ]);
  }
}
