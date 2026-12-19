import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Errors } from '../../core/http/errors';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { escapeXml, validTwilioSignature } from '../../core/integrations/phone/twilio';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser, SkipCsrf } from '../../core/security/decorators';
import { OrderCallsService } from './order-calls.service';

const Settings = z.strictObject({ enabled: z.boolean(), phone: z.string().max(40).optional() });

/** Owner settings for "new order" calls (demo extension; not in the public contract yet). */
@Controller('businesses/:businessId/order-calls')
export class OrderCallSettingsController {
  constructor(private readonly calls: OrderCallsService) {}

  @Get()
  @RequireUser()
  async get(@CurrentActor() actor: Actor, @Param('businessId') businessId: string) {
    return ok(await this.calls.getSettings(actor, businessId));
  }

  @Put()
  @RequireUser()
  async put(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Body(new ZodPipe(Settings)) body: z.infer<typeof Settings>) {
    return ok(await this.calls.putSettings(actor, businessId, body));
  }

  @Post('test')
  @HttpCode(202)
  @RequireUser()
  async test(@CurrentActor() actor: Actor, @Param('businessId') businessId: string) {
    return ok(await this.calls.testCall(actor, businessId));
  }
}

const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;

/**
 * Twilio webhooks for an order call. Public, form-encoded, verified by X-Twilio-Signature against the public URL.
 * Only <Play> of Fish Audio clips: never <Say>.
 */
@Controller('phone/order-calls/:token')
export class OrderCallWebhooksController {
  constructor(private readonly calls: OrderCallsService) {}

  private verify(req: Request): void {
    const url = `${this.calls.publicBase}${req.originalUrl}`;
    const params = Object.fromEntries(Object.entries((req.body ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    const header = req.header('x-twilio-signature');
    // Trial accounts: Twilio's TwiML proxy sends no signature; the one-time token in the path is then the only key.
    if (header === undefined && this.calls.acceptsUnsigned) return;
    if (!validTwilioSignature(this.calls.authToken, url, params, header)) throw Errors.forbidden('Bad signature');
  }

  private send(res: Response, xml: string): void {
    res.status(200).setHeader('Content-Type', 'text/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(xml);
  }

  @Post('script')
  @SkipCsrf()
  async script(@Param('token') token: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    this.verify(req);
    const call = await this.calls.findByToken(token);
    if (!call) return this.send(res, twiml('<Hangup/>'));
    const base = `${this.calls.publicBase}/v1/phone/order-calls/${token}`;
    const gather = `<Gather numDigits="1" timeout="7" action="${escapeXml(`${base}/keypress`)}" method="POST"><Play>${escapeXml(`${base}/clip/main`)}</Play></Gather>`;
    this.send(res, twiml(`<Pause length="1"/>${gather}${gather}`));
  }

  @Post('keypress')
  @SkipCsrf()
  async keypress(@Param('token') token: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    this.verify(req);
    const digits = String((req.body as Record<string, unknown> | undefined)?.Digits ?? '');
    const base = `${this.calls.publicBase}/v1/phone/order-calls/${token}`;
    if (digits !== '1') return this.send(res, twiml(`<Redirect method="POST">${escapeXml(`${base}/script`)}</Redirect>`));
    const moved = await this.calls.press(token);
    this.send(res, twiml(moved ? `<Play>${escapeXml(`${base}/clip/done`)}</Play>` : '<Hangup/>'));
  }

  /** The Fish Audio clips (<Play> fetches them with GET). The 256-bit token is the only key. */
  @Get('clip/:which')
  async clip(@Param('token') token: string, @Param('which') which: string, @Res() res: Response): Promise<void> {
    if (which !== 'main' && which !== 'done') throw Errors.notFound();
    const audio = await this.calls.clip(token, which);
    if (!audio) throw Errors.notFound();
    res.status(200).setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.send(audio);
  }
}
