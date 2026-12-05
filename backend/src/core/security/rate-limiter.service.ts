import { Injectable } from '@nestjs/common';
import { Errors } from '../http/errors';

/**
 * In-process fixed-window limiter. Adequate for the single-host pilot; a multi-replica deployment
 * should back this with Redis (D-012). Limits are abuse controls, never business authorization.
 */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  consume(bucket: string, key: string, limit: number, windowSeconds: number): void {
    const now = Date.now();
    const id = `${bucket}:${key}`;
    let w = this.windows.get(id);
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + windowSeconds * 1000 };
      this.windows.set(id, w);
    }
    w.count += 1;
    if (w.count > limit) throw Errors.rateLimited((w.resetAt - now) / 1000);
    if (this.windows.size > 50_000) this.sweep(now);
  }

  reset(): void {
    this.windows.clear();
  }

  private sweep(now: number) {
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
  }
}
