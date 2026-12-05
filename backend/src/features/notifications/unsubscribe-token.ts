import { Injectable } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { CryptoService } from '../../core/security/crypto.service';

const TOKEN_RE = /^u1\.([A-Za-z0-9_-]{43})\.([0-9a-f]{64})$/;

function uuidToBytes(id: string): Buffer {
  return Buffer.from(id.replace(/-/g, ''), 'hex');
}

function bytesToUuid(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Signed unsubscribe tokens (unsubscribe operation, "signed unsubscribe token"). A token names exactly one
 * consent record and its owner: `u1.<base64url(consentId|userId)>.<HMAC>`. It is stateless (nothing is
 * stored, so there is no stored secret to hash), cannot be forged without the server pepper, and cannot be
 * re-pointed at another user's consent because the signature covers both ids. It authorizes only withdrawal
 * of that one sender/channel/purpose consent and never touches transactional delivery.
 */
@Injectable()
export class UnsubscribeTokens {
  constructor(private readonly crypto: CryptoService) {}

  issue(consentId: string, userId: string): string {
    const payload = Buffer.concat([uuidToBytes(consentId), uuidToBytes(userId)]).toString('base64url');
    return `u1.${payload}.${this.sign(payload)}`;
  }

  /** Returns the bound consent/user or throws 400 INVALID_TOKEN_FORMAT (malformed) / 404 (not authentic). */
  verify(token: string): { consentId: string; userId: string } {
    const m = TOKEN_RE.exec(token);
    if (!m) throw Errors.badRequest('INVALID_TOKEN_FORMAT', 'The unsubscribe link is malformed');
    if (!this.crypto.safeEqual(this.sign(m[1]), m[2])) throw Errors.notFound('This unsubscribe link is not valid');
    const raw = Buffer.from(m[1], 'base64url');
    if (raw.length !== 32) throw Errors.badRequest('INVALID_TOKEN_FORMAT', 'The unsubscribe link is malformed');
    return { consentId: bytesToUuid(raw.subarray(0, 16)), userId: bytesToUuid(raw.subarray(16, 32)) };
  }

  private sign(payload: string): string {
    return this.crypto.hashToken(payload, 'unsubscribe-v1');
  }
}
