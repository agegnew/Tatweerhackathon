/**
 * Plain-text handling for support case free text (14-SECURITY §6, §8). Case text is stored and returned as
 * plain text (clients render it as text, never HTML). Payment card numbers are never stored: anything that
 * looks like a primary account number (13–19 digits, optional single spaces/dashes, valid Luhn checksum) is
 * replaced before the row is written. The regional queue additionally masks contact details and clips the
 * text, so triage sees only what it needs; the full (still card-free) text is available through the audited
 * single-case read.
 */

export const CARD_REDACTION = '[card number removed]';
export const TRIAGE_PREVIEW_MAX = 500;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const PAN_CANDIDATE = /(?<![\d])\d(?:[ -]?\d){12,18}(?![\d])/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
/** Nine or more digits (optionally `+`-prefixed, single space/dash separators): phone/account-like numbers. */
const LONG_NUMBER = /(?<![\w+])\+?\d(?:[ -]?\d){8,}(?![\w])/g;

/** Normalizes line endings, strips control characters (keeps newlines/tabs) and trims. */
export function plainText(raw: string): string {
  return raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** Replaces Luhn-valid 13–19 digit sequences (card numbers) with a fixed marker. */
export function redactCardNumbers(text: string): string {
  return text.replace(PAN_CANDIDATE, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhnValid(digits) ? CARD_REDACTION : match;
  });
}

/** Sanitized case text as stored: plain text, card numbers removed, bounded. */
export function caseText(raw: string, max: number): string {
  return redactCardNumbers(plainText(raw)).slice(0, max);
}

/** Minimized queue projection of case text: contact details masked, clipped for triage. */
export function triagePreview(text: string, max = TRIAGE_PREVIEW_MAX): string {
  const masked = text.replace(EMAIL, '[email]').replace(LONG_NUMBER, '[number]');
  return masked.length > max ? `${masked.slice(0, max - 1)}…` : masked;
}
