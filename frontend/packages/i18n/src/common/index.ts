// The shared dictionary plus two helpers that read it: describeError (API error → words) and statusLabel (enum → words).
import type { Locale } from '@liwa/utils';
import { defineMessages, lookup, translate, type MessageKey } from '../messages';
import { commonAr } from './ar';
import { commonEn, type CommonMessages } from './en';

export const common = defineMessages<CommonMessages>({ en: commonEn, ar: commonAr });
export type CommonKey = MessageKey<CommonMessages>;
export type { CommonMessages };

/** Enum families with labels under `status.<Enum>.<VALUE>`. */
export type StatusEnum = keyof CommonMessages['status'];

const humanize = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replaceAll('_', ' ');

/** `statusLabel('Order', 'READY', 'ar')` → "جاهز". Unknown values are humanized ("SOME_VALUE" → "Some value"), never shown raw. */
export function statusLabel(family: StatusEnum, value: string | null | undefined, locale: Locale): string {
  if (!value) return '';
  const key = `status.${family}.${value}`;
  return lookup(common.en, key) ? translate([common], locale, key) : humanize(value);
}

/** Error shape this module understands (ApiError from @liwa/api-client or the customer core/api.ts). */
interface ErrorLike {
  name?: string;
  status?: unknown;
  code?: unknown;
  message?: unknown;
  requestId?: unknown;
  retryAfterSeconds?: unknown;
  details?: unknown;
}

export interface DescribedError {
  /** One sentence for the person, in their language. */
  title: string;
  /** The API's own English message, for a "Details" disclosure only. */
  detail?: string;
  code?: string;
  status?: number;
  requestId?: string;
  /** First 8 characters of the request id, for "Reference: 1a2b3c4d". */
  reference?: string;
  retryAfterSeconds?: number;
  /** Validation messages keyed by field path (`lines.0.quantity`), in the API's English. */
  fieldErrors: Record<string, string>;
  /** True when retrying later (with the same Idempotency-Key) makes sense. */
  retryable: boolean;
}

/**
 * Words for a failed call. Returns null for a cancelled request (AbortError), which must never be shown.
 * Lookup order: errors.<CODE>, then errors.status.<HTTP status>, then errors.status.unknown.
 */
export function describeError(err: unknown, locale: Locale): DescribedError | null {
  if (!err) return null;
  const e = err as ErrorLike;
  if (e.name === 'AbortError') return null;
  const status = typeof e.status === 'number' ? e.status : undefined;
  let code = typeof e.code === 'string' ? e.code : undefined;
  // A raw fetch() failure (customer transport before wrapping) is a network error.
  if (!code && err instanceof TypeError) code = 'NETWORK_ERROR';
  const details = Array.isArray(e.details) ? (e.details as Array<Record<string, unknown>>) : [];
  const fromDetails = details.find((d) => typeof d?.retryAfterSeconds === 'number')?.retryAfterSeconds as number | undefined;
  const retryAfterSeconds = typeof e.retryAfterSeconds === 'number' ? e.retryAfterSeconds : fromDetails;

  let key = 'errors.status.unknown';
  if (code === 'RATE_LIMITED' && retryAfterSeconds === undefined) key = 'errors.RATE_LIMITED_SOON';
  else if (code?.startsWith('CSRF')) key = 'errors.CSRF_INVALID';
  else if (code && lookup(common.en, `errors.${code}`)) key = `errors.${code}`;
  else if (status !== undefined && lookup(common.en, `errors.status.${status}`)) key = `errors.status.${status}`;
  else if (status !== undefined && status >= 500) key = 'errors.status.500';

  const requestId = typeof e.requestId === 'string' ? e.requestId : undefined;
  const fieldErrors: Record<string, string> = {};
  for (const d of details) {
    if (typeof d?.field === 'string' && d.field && !(d.field in fieldErrors)) fieldErrors[d.field] = String(d.message ?? d.code ?? '');
  }
  const message = typeof e.message === 'string' && e.message ? e.message : undefined;
  return {
    title: translate([common], locale, key, { seconds: retryAfterSeconds ?? '' }),
    detail: status !== undefined && status > 0 ? message : undefined,
    code,
    status,
    requestId,
    reference: requestId ? requestId.slice(0, 8) : undefined,
    retryAfterSeconds,
    fieldErrors,
    retryable: status === 0 || status === undefined || status === 429 || (status ?? 0) >= 500 || code === 'PROVIDER_UNAVAILABLE',
  };
}
