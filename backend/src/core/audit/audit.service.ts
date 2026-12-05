import { Injectable } from '@nestjs/common';
import { Db } from '../database/db';
import { RequestContext } from '../http/request-context';

export interface AuditEntry {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  actorUserId?: string | null;
  businessId?: string | null;
  regionId?: string | null;
  reason?: string | null;
  /** Redacted before/after or evidence references. Never raw tokens, OTPs, card data or full addresses. */
  detail?: Record<string, unknown>;
}

const REDACT = /token|secret|otp|code_hash|password|card|cvv|address|phone|email/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, REDACT.test(k) ? '[redacted]' : redact(v, depth + 1)]),
  );
}

/** Append-only high-risk action log; joins the ambient transaction so the audit commits with the change. */
@Injectable()
export class AuditService {
  constructor(private readonly db: Db) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.exec(
      `INSERT INTO audit_events(actor_user_id, business_id, region_id, action, resource_type, resource_id, request_id, reason, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        entry.actorUserId ?? RequestContext.current()?.userId ?? null,
        entry.businessId ?? null,
        entry.regionId ?? null,
        entry.action,
        entry.resourceType,
        entry.resourceId ?? null,
        RequestContext.requestId(),
        entry.reason ?? null,
        JSON.stringify(redact(entry.detail ?? {})),
      ],
    );
  }
}
