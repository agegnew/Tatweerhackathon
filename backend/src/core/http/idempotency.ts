import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { from, lastValueFrom, Observable } from 'rxjs';
import { Db } from '../database/db';
import { actorScope, RequestWithActor } from '../security/actor';
import { CryptoService } from '../security/crypto.service';
import { Errors } from './errors';

export const IDEMPOTENT = 'liwa:idempotent';
export interface IdempotentOptions {
  operation: string;
  /** Encrypt the stored replay body (claim URLs, QR links, receipt secrets). */
  sensitive?: boolean;
}

/**
 * Marks an operation as requiring `Idempotency-Key` (12-API-SPECIFICATION §3). The record and the
 * business effect commit in ONE transaction: a concurrent duplicate blocks on the unique key, then
 * replays the committed outcome. A failed effect rolls back its record so the same key can retry.
 * Handlers that must call an external provider must not hold this transaction across the call; they
 * use durable domain identities instead (payment attempts) and do not use this decorator.
 */
export const Idempotent = (operation: string, opts: Omit<IdempotentOptions, 'operation'> = {}) =>
  SetMetadata(IDEMPOTENT, { operation, ...opts } satisfies IdempotentOptions);

const RETENTION_HOURS = 24;

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
    private readonly crypto: CryptoService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const opts = this.reflector.get<IdempotentOptions | undefined>(IDEMPOTENT, ctx.getHandler());
    if (!opts) return next.handle();
    const req = ctx.switchToHttp().getRequest<RequestWithActor>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 128 || !/^[\x21-\x7e]+$/.test(key)) {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header (8-128 visible characters) is required');
    }
    const scope = req.actor ? actorScope(req.actor) : null;
    if (!scope) throw Errors.sessionRequired();
    const requestHash = this.crypto.sha256Hex(
      canonical({ m: req.method, p: req.originalUrl.split('?')[0], b: req.body ?? null, q: req.query ?? {} }),
    );

    return from(
      this.db.transaction(async () => {
        const inserted = await this.db.query(
          `INSERT INTO idempotency_records(actor_scope, operation, key, request_hash, status, expires_at)
           VALUES ($1,$2,$3,$4,'PROCESSING', now() + make_interval(hours => $5))
           ON CONFLICT (actor_scope, operation, key) DO NOTHING RETURNING id`,
          [scope, opts.operation, key, requestHash, RETENTION_HOURS],
        );
        if (!inserted.length) {
          const existing = await this.db.one(
            `SELECT id, request_hash, status, response_status, response_body, response_body_encrypted, expires_at
               FROM idempotency_records WHERE actor_scope=$1 AND operation=$2 AND key=$3 FOR UPDATE`,
            [scope, opts.operation, key],
          );
          if (new Date(existing.expires_at).getTime() > Date.now() || existing.status === 'PROCESSING') {
            if (existing.request_hash !== requestHash) {
              throw Errors.conflict('IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used with a different request');
            }
            if (existing.status === 'COMPLETED') {
              res.status(existing.response_status);
              res.setHeader('Idempotent-Replayed', 'true');
              return existing.response_body_encrypted
                ? JSON.parse(this.crypto.decrypt(existing.response_body_encrypted))
                : existing.response_body;
            }
          }
          // Expired record: start over under the same key.
          await this.db.exec(
            `UPDATE idempotency_records SET request_hash=$2, status='PROCESSING', response_status=NULL, response_body=NULL,
                    response_body_encrypted=NULL, expires_at = now() + make_interval(hours => $3), updated_at=now() WHERE id=$1`,
            [existing.id, requestHash, RETENTION_HOURS],
          );
        }
        const body = await lastValueFrom(next.handle(), { defaultValue: undefined });
        const status = res.statusCode;
        await this.db.exec(
          `UPDATE idempotency_records SET status='COMPLETED', response_status=$4, response_body=$5, response_body_encrypted=$6, updated_at=now()
            WHERE actor_scope=$1 AND operation=$2 AND key=$3`,
          [
            scope,
            opts.operation,
            key,
            status,
            opts.sensitive ? null : JSON.stringify(body ?? null),
            opts.sensitive ? this.crypto.encrypt(JSON.stringify(body ?? null)) : null,
          ],
        );
        return body;
      }),
    );
  }
}
