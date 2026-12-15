// Counter QR payloads: the one contract between the customer app (shows the code) and the business Counter (scans it).
// _rulings.md §4 / _critic.md §2.6. Versioned, plain text on purpose: a stranger's camera app shows text, not a link,
// and only the business app's scanner acts on them. Tokens are base64url and ids are UUIDs, so neither contains ":".
//
//   LIWA-PROOF:1:VISIT:<token>                                  visit stamp proof      (POST /me/visit-proofs {purpose:'VISIT'})
//   LIWA-PROOF:1:EXPERIENCE:<token>                             experience proof       (purpose:'EXPERIENCE')
//   LIWA-REDEEM:1:<businessId>:<redemptionId>:<redemptionToken> reward redemption      (POST /rewards/{grantId}/reserve)
//   LIWA-CHECKIN:1:<checkinId>                                  staff check-in         (behind NEXT_PUBLIC_FEATURE_STAFF_CHECKIN, off)
//
// The parser also accepts biz-sell's earlier forms (LIWA:VP:VISIT:<t>, LIWA:VP:EXPERIENCE:<t>, LIWA:RR:<b>:<r>:<t>).

export type ProofPurpose = 'VISIT' | 'EXPERIENCE';

export type CounterCode =
  | { kind: 'PROOF'; purpose: ProofPurpose; token: string }
  | { kind: 'REDEEM'; businessId: string; redemptionId: string; token: string }
  | { kind: 'CHECKIN'; checkinId: string };

export type CounterCodeKind = CounterCode['kind'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{8,512}$/;

function check(value: string, re: RegExp, what: string): string {
  if (!re.test(value)) throw new RangeError(`Invalid ${what} for a counter code`);
  return value;
}

/** Text to render as the QR (and to show as a copyable fallback). Throws on a malformed id or token. */
export function encodeCounterCode(code: CounterCode): string {
  switch (code.kind) {
    case 'PROOF':
      if (code.purpose !== 'VISIT' && code.purpose !== 'EXPERIENCE') throw new RangeError('Invalid proof purpose');
      return `LIWA-PROOF:1:${code.purpose}:${check(code.token, TOKEN, 'token')}`;
    case 'REDEEM':
      return `LIWA-REDEEM:1:${check(code.businessId, UUID, 'businessId')}:${check(code.redemptionId, UUID, 'redemptionId')}:${check(code.token, TOKEN, 'token')}`;
    case 'CHECKIN':
      return `LIWA-CHECKIN:1:${check(code.checkinId, UUID, 'checkinId')}`;
  }
}

/** Visit/experience proof code. */
export const proofCode = (purpose: ProofPurpose, token: string) => encodeCounterCode({ kind: 'PROOF', purpose, token });
/** Reward redemption code. */
export const redeemCode = (businessId: string, redemptionId: string, token: string) =>
  encodeCounterCode({ kind: 'REDEEM', businessId, redemptionId, token });

/**
 * Read a scanned or typed code. Returns null for anything that is not a Liwa counter code (including a checkout link
 * or another app's QR), so the scanner can say "This isn't a Liwa code". Ids are lower-cased; tokens are kept as-is.
 */
export function parseCounterCode(raw: string | null | undefined): CounterCode | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 1024) return null;
  const parts = text.split(':');
  const head = parts[0].toUpperCase();
  const ok = (v: string | undefined, re: RegExp): v is string => typeof v === 'string' && re.test(v);

  if (head === 'LIWA-PROOF' && parts[1] === '1' && parts.length === 4) {
    const purpose = parts[2].toUpperCase();
    if ((purpose === 'VISIT' || purpose === 'EXPERIENCE') && ok(parts[3], TOKEN)) return { kind: 'PROOF', purpose, token: parts[3] };
    return null;
  }
  if (head === 'LIWA-REDEEM' && parts[1] === '1' && parts.length === 5) {
    const [, , b, r, t] = parts;
    if (ok(b, UUID) && ok(r, UUID) && ok(t, TOKEN)) return { kind: 'REDEEM', businessId: b.toLowerCase(), redemptionId: r.toLowerCase(), token: t };
    return null;
  }
  if (head === 'LIWA-CHECKIN' && parts[1] === '1' && parts.length === 3) {
    return ok(parts[2], UUID) ? { kind: 'CHECKIN', checkinId: parts[2].toLowerCase() } : null;
  }
  // Legacy biz-sell drafts.
  if (head === 'LIWA' && parts[1]?.toUpperCase() === 'VP' && parts.length === 4) {
    const purpose = parts[2].toUpperCase();
    if ((purpose === 'VISIT' || purpose === 'EXPERIENCE') && ok(parts[3], TOKEN)) return { kind: 'PROOF', purpose, token: parts[3] };
    return null;
  }
  if (head === 'LIWA' && parts[1]?.toUpperCase() === 'RR' && parts.length === 5) {
    const [, , b, r, t] = parts;
    if (ok(b, UUID) && ok(r, UUID) && ok(t, TOKEN)) return { kind: 'REDEEM', businessId: b.toLowerCase(), redemptionId: r.toLowerCase(), token: t };
    return null;
  }
  return null;
}
