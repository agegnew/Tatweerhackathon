import { Errors } from '../../core/http/errors';

export type IdentifierKind = 'PHONE' | 'EMAIL';

const E164 = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** Normalizes a phone (E.164; UAE local 05XXXXXXXX accepted) or email so uniqueness survives formatting. */
export function normalizeIdentifier(kind: IdentifierKind, raw: string): string {
  const value = raw.trim();
  if (kind === 'PHONE') {
    let digits = value.replace(/[\s\-().]/g, '');
    if (/^00\d+$/.test(digits)) digits = `+${digits.slice(2)}`;
    if (/^05\d{8}$/.test(digits)) digits = `+971${digits.slice(1)}`;
    if (!E164.test(digits)) throw Errors.validation('Phone number must be in international format', [{ field: 'identifier', code: 'invalid_phone' }]);
    return digits;
  }
  const email = value.toLowerCase();
  if (!EMAIL.test(email) || email.length > 320) {
    throw Errors.validation('Email address is invalid', [{ field: 'identifier', code: 'invalid_email' }]);
  }
  return email;
}
