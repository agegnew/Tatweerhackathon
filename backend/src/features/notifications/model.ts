import { z } from 'zod';
import { Errors } from '../../core/http/errors';
import { decodeCursor } from '../../core/http/pagination';
import { zQueryInt } from '../../core/http/zod.pipe';
import { isUuid } from '../memberships/access.service';

export const CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'IN_APP'] as const;
export type Channel = (typeof CHANNELS)[number];

export const PURPOSES = ['MERCHANT_MARKETING', 'REGION_MARKETING'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const AUDIENCES = ['CONSENTED_FOLLOWERS', 'CONSENTED_PREVIOUS_CUSTOMERS', 'CONSENTED_ALL'] as const;
export type Audience = (typeof AUDIENCES)[number];

export type NewsletterStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED';

/** Who sends marketing and therefore whose consent applies: exactly one business OR one region (12-API §7). */
export type Sender = { kind: 'BUSINESS'; businessId: string } | { kind: 'REGION'; regionId: string };

export function purposeOf(sender: Sender): Purpose {
  return sender.kind === 'BUSINESS' ? 'MERCHANT_MARKETING' : 'REGION_MARKETING';
}

export function senderId(sender: Sender): string {
  return sender.kind === 'BUSINESS' ? sender.businessId : sender.regionId;
}

/** SQL column that identifies the sender on consents, campaigns and notifications. */
export function senderColumn(sender: Sender): 'business_id' | 'region_id' {
  return sender.kind === 'BUSINESS' ? 'business_id' : 'region_id';
}

/** Exact (microsecond) UTC timestamp text used as a cursor key, so keyset pagination never skips rows. */
export const CURSOR_AT = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export function parseTimeCursor(raw: string | undefined): { at: string; id: string } | null {
  const c = decodeCursor(raw);
  if (!c) return null;
  if (typeof c.k !== 'string' || Number.isNaN(Date.parse(c.k)) || !isUuid(c.id)) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return { at: c.k, id: c.id };
}

export interface PageInput {
  cursor?: string;
  limit: number;
}

/** Cursor list query (contract: cursor ≤ 200 chars, limit 1–100, default 20). */
export const ListQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(20),
});
