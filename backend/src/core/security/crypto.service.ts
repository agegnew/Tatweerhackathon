import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { AppConfig } from '../config/app-config';

/**
 * Token, identifier and field-encryption primitives. Raw secrets (session tokens, QR secrets, claim
 * secrets, OTP codes) are never stored: only keyed HMAC hashes are persisted (14-SECURITY §2,§4).
 */
@Injectable()
export class CryptoService {
  private readonly pepper: Buffer;
  private readonly key: Buffer;

  constructor(config: AppConfig) {
    this.pepper = Buffer.from(config.env.TOKEN_PEPPER, 'utf8');
    this.key = Buffer.from(config.env.DATA_ENCRYPTION_KEY, 'base64');
  }

  /** High-entropy URL-safe opaque token (default 32 bytes = 256 bits). */
  randomToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  /** Numeric one-time code of the given length using a CSPRNG. */
  numericCode(length = 6): string {
    let out = '';
    for (let i = 0; i < length; i++) out += String(randomInt(0, 10));
    return out;
  }

  /** Keyed hash for lookup of opaque secrets. `purpose` domain-separates token kinds. */
  hashToken(token: string, purpose = 'token'): string {
    return createHmac('sha256', this.pepper).update(`${purpose}:${token}`).digest('hex');
  }

  /** Short non-reversible fingerprint safe for logs. */
  fingerprint(token: string): string {
    return this.hashToken(token, 'fingerprint').slice(0, 10);
  }

  /** Deterministic CSRF token bound to the raw session token (stable across tabs, rotates with the session). */
  csrfTokenFor(sessionToken: string): string {
    return createHmac('sha256', this.pepper).update(`csrf:${sessionToken}`).digest('base64url');
  }

  sha256Hex(input: string | Buffer): string {
    return createHash('sha256').update(input).digest('hex');
  }

  safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  }

  hmacHex(secret: string, payload: string | Buffer): string {
    return createHmac('sha256', secret).update(payload).digest('hex');
  }

  /** AES-256-GCM: returns iv(12) | tag(16) | ciphertext. */
  encrypt(plaintext: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  decrypt(blob: Buffer): string {
    const iv = blob.subarray(0, 12);
    const tag = blob.subarray(12, 28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8');
  }
}
