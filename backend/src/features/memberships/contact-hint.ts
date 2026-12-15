/**
 * Privacy-safe contact hints for team screens (biz-core G2/G3): enough for an owner to recognise "which helper is
 * this" without exposing the full phone number or email address. The full identifier never leaves the server here.
 *
 *   cashier@example.invalid → ca•••@example.invalid      +971501234567 → +97150•••4567
 */
const MASK = '•••';

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return MASK;
  const local = email.slice(0, at);
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}${MASK}@${email.slice(at + 1)}`;
}

export function maskPhone(phone: string): string {
  if (phone.length < 8) return `${MASK}${phone.slice(-2)}`;
  return `${phone.slice(0, 6)}${MASK}${phone.slice(-4)}`;
}

/** Masks a normalized identifier of either kind (`PHONE`/`EMAIL`); unknown kinds are fully hidden. */
export function contactHint(kind: string | null | undefined, value: string | null | undefined): string | null {
  if (!value) return null;
  if (kind === 'EMAIL' || (!kind && value.includes('@'))) return maskEmail(value);
  if (kind === 'PHONE' || !kind) return maskPhone(value);
  return MASK;
}
