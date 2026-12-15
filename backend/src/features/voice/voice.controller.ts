import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { AppConfig } from '../../core/config/app-config';
import { DomainError, Errors } from '../../core/http/errors';
import { ZodPipe } from '../../core/http/zod.pipe';
import { FishAudio } from '../../core/integrations/voice/fish-audio';
import { Actor, actorScope, CurrentActor } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';

/** One spoken chunk. The client splits answers by sentence, so the first one starts quickly. */
export const MAX_SPEECH_CHARS = 400;
const TIMEOUT_MS = 20_000;
const SpeechQuery = z.strictObject({
  text: z.string().trim().min(1).max(MAX_SPEECH_CHARS),
  lang: z.enum(['en', 'ar']).default('en'),
});

/**
 * Spoken guide replies (Talk to Liwa). GET so an <audio> element can stream it while Fish Audio is still sending
 * bytes. Fish Audio is the only voice: when it is off or fails, the client stays silent and shows the text.
 */
@Controller('voice')
export class VoiceController {
  constructor(
    private readonly fish: FishAudio,
    private readonly limiter: RateLimiter,
    private readonly config: AppConfig,
  ) {}

  @Get('speech')
  async speech(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(SpeechQuery)) q: z.infer<typeof SpeechQuery>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const perIp = this.config.env.VOICE_SPEECH_PER_IP_PER_HOUR;
    if (!this.fish.available || perIp === 0) throw Errors.notFound('Server voice is not enabled');
    if (actor.ip) this.limiter.consume('voice-ip', actor.ip, perIp, 3600);
    const scope = actorScope(actor);
    if (scope) this.limiter.consume('voice-session', scope, 60, 60);
    this.limiter.consume('voice-global', 'all', 5000, 3600);

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    req.on('close', () => ac.abort());
    let upstream: globalThis.Response;
    try {
      upstream = await this.fish.request(q.text, q.lang, ac.signal);
    } catch {
      clearTimeout(timer);
      throw new DomainError(502, 'UPSTREAM_UNAVAILABLE', 'The voice service did not answer');
    }
    if (!upstream.ok || !upstream.body) {
      clearTimeout(timer);
      throw new DomainError(502, 'UPSTREAM_UNAVAILABLE', 'The voice service refused the request');
    }
    res.status(200);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    const audio = Readable.fromWeb(upstream.body as unknown as WebReadableStream<Uint8Array>);
    audio.on('close', () => clearTimeout(timer));
    audio.on('error', () => {
      clearTimeout(timer);
      res.destroy();
    });
    audio.pipe(res);
  }
}
