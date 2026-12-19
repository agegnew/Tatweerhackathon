import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { placeCall, type TwilioAccount } from '../../core/integrations/phone/twilio';
import { FishAudio } from '../../core/integrations/voice/fish-audio';
import type { DomainEvent } from '../../core/messaging/outbox.types';
import { Actor } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService } from '../memberships/access.service';
import { OrdersService } from '../orders/orders.service';

const CALL_LIFETIME_MIN = 30;
const CLIP_TIMEOUT_MS = 25_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 8_000;

const AR_NUMBERS = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'];
const DONE_ORDER = 'تم. الطلب قيد التحضير الآن. شكرًا.';
const TEST_MAIN = 'هذه مكالمة تجريبية من ليوا. عند كل طلب جديد ستصلك مكالمة مثلها. اضغط واحد للتأكيد.';
const TEST_DONE = 'تم التأكيد. شكرًا لك.';

export interface CallSettingsDto {
  available: boolean;
  enabled: boolean;
  phoneMasked: string | null;
}

/** UAE local (05XXXXXXXX) or international (+…) → E.164, else null. */
export function toE164(raw: string): string | null {
  let d = raw.replace(/[\s\-().]/g, '');
  if (/^00\d+$/.test(d)) d = `+${d.slice(2)}`;
  if (/^05\d{8}$/.test(d)) d = `+971${d.slice(1)}`;
  return /^\+[1-9]\d{7,14}$/.test(d) ? d : null;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * "New order" phone calls (owner opt-in). Owner rule: the call speaks with Fish Audio only — both clips are made and
 * stored BEFORE Twilio is asked to dial, and the script only <Play>s them. No clip, no call.
 */
@Injectable()
export class OrderCallsService implements OnModuleDestroy {
  private readonly log = new Logger('OrderCalls');
  fetchImpl: typeof fetch = (...args) => fetch(...args);
  /** Pending clip retries; cleared on shutdown so none runs against a closed database. */
  private readonly retries = new Set<NodeJS.Timeout>();

  onModuleDestroy(): void {
    for (const t of this.retries) clearTimeout(t);
    this.retries.clear();
  }

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly fish: FishAudio,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly orders: OrdersService,
    private readonly limiter: RateLimiter,
  ) {}

  private get account(): TwilioAccount | null {
    const e = this.config.env;
    if (!e.TWILIO_ACCOUNT_SID.trim() || !e.TWILIO_AUTH_TOKEN.trim() || !e.TWILIO_FROM_NUMBER.trim() || !e.EXTERNAL_EFFECTS_ENABLED) return null;
    return { accountSid: e.TWILIO_ACCOUNT_SID.trim(), authToken: e.TWILIO_AUTH_TOKEN.trim(), from: e.TWILIO_FROM_NUMBER.trim() };
  }

  /** Twilio trial: accept webhooks that carry no signature (see TWILIO_TRIAL_UNSIGNED_WEBHOOKS). */
  get acceptsUnsigned(): boolean {
    return this.config.env.TWILIO_TRIAL_UNSIGNED_WEBHOOKS;
  }

  get authToken(): string {
    return this.config.env.TWILIO_AUTH_TOKEN.trim();
  }

  /** Public base Twilio calls back (https only). */
  get publicBase(): string {
    return this.config.env.PUBLIC_API_BASE_URL.replace(/\/+$/, '');
  }

  get available(): boolean {
    return this.account !== null && this.fish.available && this.publicBase.startsWith('https://');
  }

  // ------------------------------------------------------------------ owner settings

  async getSettings(actor: Actor, businessId: string): Promise<CallSettingsDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
    const row = await this.db.maybeOne<{ enabled: boolean; phone_last4: string }>(
      `SELECT enabled, phone_last4 FROM business_call_settings WHERE business_id = $1`,
      [access.businessId],
    );
    return { available: this.available, enabled: row?.enabled ?? false, phoneMasked: row ? `•••• ${row.phone_last4}` : null };
  }

  async putSettings(actor: Actor, businessId: string, body: { enabled: boolean; phone?: string }): Promise<CallSettingsDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
    const userId = actor.user!.id;
    if (body.phone !== undefined && body.phone.trim() !== '') {
      const e164 = toE164(body.phone);
      if (!e164) throw Errors.unprocessable('PHONE_INVALID', 'Enter a mobile number like 050 123 4567');
      await this.db.exec(
        `INSERT INTO business_call_settings(business_id, phone_encrypted, phone_last4, enabled, enabled_by_user_id)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (business_id) DO UPDATE SET phone_encrypted = EXCLUDED.phone_encrypted, phone_last4 = EXCLUDED.phone_last4,
           enabled = EXCLUDED.enabled, enabled_by_user_id = EXCLUDED.enabled_by_user_id, updated_at = now()`,
        [access.businessId, this.crypto.encrypt(e164), e164.slice(-4), body.enabled, userId],
      );
    } else {
      const updated = await this.db.maybeOne(
        `UPDATE business_call_settings SET enabled = $2, enabled_by_user_id = $3, updated_at = now() WHERE business_id = $1 RETURNING business_id`,
        [access.businessId, body.enabled, userId],
      );
      if (!updated && body.enabled) throw Errors.unprocessable('PHONE_REQUIRED', 'Add a phone number first');
    }
    return this.getSettings(actor, businessId);
  }

  /** Places a test call right away and reports Twilio's answer (trial accounts: verified numbers only). */
  async testCall(actor: Actor, businessId: string): Promise<{ status: 'CALLING' }> {
    const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
    if (!this.available) throw Errors.featureDisabled('Order calls');
    this.limiter.consume('order-call-test', access.businessId, 3, 3600);
    const row = await this.db.maybeOne<{ id: string }>(
      `INSERT INTO order_calls(kind, business_id, expires_at) SELECT 'TEST', $1, now() + interval '${CALL_LIFETIME_MIN} minutes'
        WHERE EXISTS (SELECT 1 FROM business_call_settings WHERE business_id = $1) RETURNING id`,
      [access.businessId],
    );
    if (!row) throw Errors.unprocessable('PHONE_REQUIRED', 'Add a phone number first');
    const out = await this.dispatch(row.id);
    if (!out.ok) throw new DomainError(502, 'CALL_FAILED', out.message);
    return { status: 'CALLING' };
  }

  // ------------------------------------------------------------------ order events

  /** order.confirmed (inside the consumer transaction): queue one call per online order; dial after commit. */
  async onOrderConfirmed(event: DomainEvent): Promise<void> {
    const p = event.payload as { orderId?: string; businessId?: string; channel?: string };
    if (!p.orderId || !p.businessId || p.channel !== 'ONLINE') return;
    const row = await this.db.maybeOne<{ id: string }>(
      `INSERT INTO order_calls(kind, order_id, business_id, expires_at)
       SELECT 'ORDER', o.id, o.business_id, now() + interval '${CALL_LIFETIME_MIN} minutes'
         FROM orders o JOIN business_call_settings s ON s.business_id = o.business_id AND s.enabled
        WHERE o.id = $1 AND o.business_id = $2 AND o.status = 'CONFIRMED'
       ON CONFLICT (order_id) DO NOTHING RETURNING id`,
      [p.orderId, p.businessId],
    );
    if (!row || !this.available) return;
    this.db.afterCommit(() => this.db.detached(() => this.dispatch(row.id).then(() => undefined)));
  }

  // ------------------------------------------------------------------ dialing (outside any transaction)

  async dispatch(callId: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const call = await this.db.maybeOne<{ id: string; kind: 'ORDER' | 'TEST'; order_id: string | null; business_id: string; attempts: number }>(
      `UPDATE order_calls SET status = 'DIALING', attempts = attempts + 1, updated_at = now()
        WHERE id = $1 AND status = 'QUEUED' AND expires_at > now() RETURNING id, kind, order_id, business_id, attempts`,
      [callId],
    );
    if (!call) return { ok: false, message: 'Call already handled.' };
    const account = this.account;
    const settings = await this.db.maybeOne<{ phone_encrypted: Buffer; enabled: boolean }>(
      `SELECT phone_encrypted, enabled FROM business_call_settings WHERE business_id = $1`,
      [call.business_id],
    );
    if (!account || !settings || (call.kind === 'ORDER' && !settings.enabled)) return this.fail(call.id, 'Calls are off.');

    const mainText = call.kind === 'TEST' ? TEST_MAIN : await this.orderScript(call.order_id!);
    const doneText = call.kind === 'TEST' ? TEST_DONE : DONE_ORDER;
    const [main, done] = await Promise.all([this.fish.buffer(mainText, 'ar', CLIP_TIMEOUT_MS), this.fish.buffer(doneText, 'ar', CLIP_TIMEOUT_MS)]);
    if (!main || !done) {
      // Never fall back to a robot voice: retry the clip later, then give up silently.
      if (call.attempts < MAX_ATTEMPTS) {
        await this.db.exec(`UPDATE order_calls SET status = 'QUEUED', error = 'voice not ready', updated_at = now() WHERE id = $1`, [call.id]);
        if (call.kind === 'ORDER') {
          const timer = setTimeout(() => {
            this.retries.delete(timer);
            void this.db.detached(() => this.dispatch(call.id)).catch(() => undefined);
          }, RETRY_MS);
          timer.unref?.();
          this.retries.add(timer);
        }
        return { ok: false, message: 'The voice is not ready; try again.' };
      }
      return this.fail(call.id, 'Fish Audio did not produce the clip.');
    }
    const token = randomBytes(32).toString('base64url');
    await this.db.exec(`UPDATE order_calls SET token_hash = $2, clip_main = $3, clip_done = $4, updated_at = now() WHERE id = $1`, [
      call.id,
      hashToken(token),
      main,
      done,
    ]);
    const to = this.crypto.decrypt(settings.phone_encrypted);
    const out = await placeCall(account, to, `${this.publicBase}/v1/phone/order-calls/${token}/script`, this.fetchImpl);
    if (!out.ok) return this.fail(call.id, out.message);
    await this.db.exec(`UPDATE order_calls SET status = 'CALLED', twilio_sid = $2, error = NULL, updated_at = now() WHERE id = $1`, [call.id, out.sid]);
    return { ok: true };
  }

  private async fail(id: string, message: string): Promise<{ ok: false; message: string }> {
    this.log.warn(`order call ${id} failed: ${message}`);
    await this.db.exec(`UPDATE order_calls SET status = 'FAILED', error = $2, updated_at = now() WHERE id = $1`, [id, message.slice(0, 300)]);
    return { ok: false, message };
  }

  /** "New Liwa order: two Khalas dates, pickup. Press 1 to start preparing." In Arabic. */
  private async orderScript(orderId: string): Promise<string> {
    const lines = await this.db.query<{ quantity: number; name_ar: string | null; name_en: string }>(
      `SELECT ol.quantity, p.name_ar, p.name_en FROM order_lines ol
         JOIN product_variants v ON v.id = ol.variant_id JOIN products p ON p.id = v.product_id
        WHERE ol.order_id = $1 ORDER BY ol.id LIMIT 4`,
      [orderId],
    );
    const items = lines.slice(0, 3).map((l) => {
      const name = (l.name_ar ?? l.name_en).replace(/^(Demo |تجريبي )/, '');
      const qty = l.quantity <= 10 ? AR_NUMBERS[l.quantity] : String(l.quantity);
      return `${qty} ${name}`;
    });
    const more = lines.length > 3 ? ' وغيرها' : '';
    const what = items.length ? `${items.join('، ')}${more}.` : '';
    return `طلب جديد من ليوا. ${what} اضغط واحد لبدء التحضير.`;
  }

  // ------------------------------------------------------------------ Twilio webhooks

  async findByToken(token: string): Promise<{ id: string; kind: 'ORDER' | 'TEST'; order_id: string | null; business_id: string; status: string } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return this.db.maybeOne(
      `SELECT id, kind, order_id, business_id, status FROM order_calls WHERE token_hash = $1 AND expires_at > now()`,
      [hashToken(token)],
    );
  }

  async clip(token: string, which: 'main' | 'done'): Promise<Buffer | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = await this.db.maybeOne<{ clip: Buffer | null }>(
      `SELECT ${which === 'main' ? 'clip_main' : 'clip_done'} AS clip FROM order_calls WHERE token_hash = $1 AND expires_at > now()`,
      [hashToken(token)],
    );
    return row?.clip ?? null;
  }

  /** Key 1: TEST → confirmed; ORDER → CONFIRMED→PREPARING as the owner who turned calls on. False when nothing moved. */
  async press(token: string): Promise<boolean> {
    const call = await this.findByToken(token);
    if (!call) return false;
    if (call.kind === 'TEST') {
      await this.db.exec(`UPDATE order_calls SET status = 'PRESSED', pressed_at = now(), updated_at = now() WHERE id = $1`, [call.id]);
      return true;
    }
    const ctx = await this.db.maybeOne<{ user_id: string; display_name: string; locale: 'en' | 'ar'; status: string; version: number; order_status: string }>(
      `SELECT u.id AS user_id, u.display_name, u.locale, u.status, o.version, o.status AS order_status
         FROM business_call_settings s JOIN users u ON u.id = s.enabled_by_user_id
         JOIN orders o ON o.id = $2 AND o.business_id = s.business_id
        WHERE s.business_id = $1`,
      [call.business_id, call.order_id],
    );
    if (!ctx || ctx.order_status !== 'CONFIRMED') return false;
    const actor: Actor = {
      requestId: `order-call-${call.id}`,
      userSession: null,
      guestSession: null,
      user: { id: ctx.user_id, displayName: ctx.display_name, locale: ctx.locale, status: ctx.status },
    };
    try {
      await this.orders.advanceFulfillment(actor, call.business_id, call.order_id!, ctx.version, { toStatus: 'PREPARING' });
    } catch (err) {
      this.log.warn(`order call ${call.id}: keypress could not advance the order: ${(err as Error).message}`);
      return false;
    }
    await this.db.exec(`UPDATE order_calls SET status = 'PRESSED', pressed_at = now(), updated_at = now() WHERE id = $1`, [call.id]);
    return true;
  }
}
