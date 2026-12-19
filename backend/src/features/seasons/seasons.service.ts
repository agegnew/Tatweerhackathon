import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { AwardDto, AwardsService } from './awards.service';
import {
  AcceptInputDto,
  BookingInputDto,
  BookingsQueryDto,
  CareInputDto,
  DeclineInputDto,
  OfferInputDto,
  OfferPatchDto,
  ProgressInputDto,
  PublicOffersQueryDto,
  ReadyInputDto,
  SeasonKind,
} from './seasons.schemas';

type Localized = { en: string; ar?: string };

export interface SeasonOfferDto {
  id: string;
  businessId: string;
  business: { name: Localized; category: string; regionId: string };
  kind: SeasonKind;
  title: Localized;
  unit: Localized;
  variety: string | null;
  priceMinor: number;
  depositMinor: number;
  capacity: number;
  booked: number;
  left: number;
  maxPerBooking: number;
  windowStart: string;
  windowEnd: string;
  occasions: string[];
  award: AwardDto | null;
  status: 'OPEN' | 'PAUSED' | 'READY' | 'CLOSED';
  pickedOn: string | null;
  readyAt: string | null;
  bookable: boolean;
}

export interface RecipientDto {
  name: string;
  city: string;
  phoneLast4: string | null;
  /** Merchant views only: the farm needs the number to deliver the basket. */
  phone?: string | null;
}

export interface SeasonBookingDto {
  id: string;
  reference: string;
  offer: SeasonOfferDto;
  businessId: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  depositMinor: number;
  balanceMinor: number;
  refundedMinor: number;
  paymentMethod: string;
  status: 'BOOKED' | 'ACCEPTED' | 'READY' | 'DELIVERED' | 'CANCELLED' | 'DECLINED';
  recipients: RecipientDto[];
  giftMessage: string | null;
  occasion: string | null;
  dueDate: string | null;
  note: string | null;
  makerNote: string | null;
  madeBy: string | null;
  progress: { photoUrl: string; note: string | null; at: string } | null;
  careDone: string[];
  depositPaidAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  closedAt: string | null;
  createdAt: string;
  version: number;
  /** Merchant views only. */
  customer?: { displayName: string };
  isSimulated: true;
}

const REF_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const REF_PREFIX: Record<SeasonKind, string> = { BISHARA: 'BSH', TANBEET: 'TNB', CHAMPION: 'CHP', MADE_TO_ORDER: 'MTO' };
/** A craft piece needs at least two weeks; the maker can move the date when accepting. */
const MIN_LEAD_DAYS = 14;
const TODAY = `(now() AT TIME ZONE 'Asia/Dubai')::date`;

const OFFER_SELECT = `
  o.*, to_char(o.window_start, 'YYYY-MM-DD') AS ws, to_char(o.window_end, 'YYYY-MM-DD') AS we,
  to_char(o.picked_on, 'YYYY-MM-DD') AS picked, (o.window_end >= ${TODAY}) AS in_window,
  b.name_en AS b_name_en, b.name_ar AS b_name_ar, b.category AS b_category, b.region_id AS b_region_id, b.status AS b_status`;

function iso(v: unknown): string | null {
  return v ? new Date(v as string).toISOString() : null;
}

function loc(en: string, ar: string | null | undefined): Localized {
  return ar ? { en, ar } : { en };
}

function dateText(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = v as Date;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * After Liwa (migration 0660): book ahead with a deposit. One building block serves four seasons the farms and
 * makers already work to: Bishara (first rutab, May–June), Tanbeet kits (February–March), champion dates (Ramadan,
 * July) and Talli/Sadu made for an occasion (Eid, weddings).
 *
 *  - A farm or maker (offers.manage) opens an offer with a price, a deposit, a cap and a window.
 *  - A visitor books: the deposit is paid now through the AirPay simulator, the balance on delivery. The cap is
 *    enforced under the offer row lock, so it is never oversold.
 *  - Bishara, Tanbeet and champion offers are fulfilled together: "ready" moves every booking at once and tells
 *    each visitor (e.g. "Bishara is ready"). Made-to-order bookings are handled one by one: accept (with a date and
 *    the apprentice credit), a photo halfway, ready, delivered.
 *  - A visitor can cancel before the work starts; a maker can decline. Either way the deposit is refunded in full.
 *
 * Deposits are simulated like every payment in the demo and never enter the sale or settlement ledgers.
 */
@Injectable()
export class SeasonsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly awards: AwardsService,
    private readonly outbox: OutboxService,
    private readonly crypto: CryptoService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------------- public

  async listPublic(q: PublicOffersQueryDto): Promise<SeasonOfferDto[]> {
    const rows = await this.db.query(
      `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id
        WHERE o.status IN ('OPEN','READY') AND o.window_end >= ${TODAY} AND b.status = 'VERIFIED'
          AND ($1::text IS NULL OR o.kind = $1) AND ($2::uuid IS NULL OR b.region_id = $2)
        ORDER BY o.window_start, o.created_at LIMIT $3`,
      [q.kind ?? null, q.regionId ?? null, q.limit],
    );
    return this.offerDtos(rows);
  }

  async listForBusiness(businessId: string): Promise<SeasonOfferDto[]> {
    if (!isUuid(businessId)) throw Errors.notFound('Business not found');
    const rows = await this.db.query(
      `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id
        WHERE o.business_id = $1 AND o.status IN ('OPEN','READY') AND o.window_end >= ${TODAY} AND b.status = 'VERIFIED'
        ORDER BY o.window_start, o.created_at`,
      [businessId],
    );
    return this.offerDtos(rows);
  }

  async getPublic(offerId: string): Promise<SeasonOfferDto> {
    const row = isUuid(offerId)
      ? await this.db.maybeOne(
          `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id
            WHERE o.id = $1 AND b.status = 'VERIFIED' AND o.status <> 'PAUSED'`,
          [offerId],
        )
      : null;
    if (!row) throw Errors.notFound('Offer not found');
    return (await this.offerDtos([row]))[0];
  }

  // ---------------------------------------------------------------------------------------------------- visitor

  async book(actor: Actor, offerId: string, input: BookingInputDto): Promise<SeasonBookingDto> {
    const userId = actor.user?.id;
    if (!userId) throw Errors.sessionRequired();
    if (!isUuid(offerId)) throw Errors.notFound('Offer not found');
    this.limiter.consume('season-book', userId, 12, 3600);
    const id = await this.db.transaction(async () => {
      const offer = await this.db.maybeOne(
        `SELECT o.*, (o.window_end >= ${TODAY}) AS in_window, b.status AS b_status,
                to_char(o.window_start, 'YYYY-MM-DD') AS ws, to_char(o.window_end, 'YYYY-MM-DD') AS we,
                to_char(${TODAY} + ${MIN_LEAD_DAYS}, 'YYYY-MM-DD') AS earliest_due
           FROM season_offers o JOIN businesses b ON b.id = o.business_id
          WHERE o.id = $1 FOR UPDATE OF o`,
        [offerId],
      );
      if (!offer || offer.b_status !== 'VERIFIED' || offer.status === 'PAUSED') throw Errors.notFound('Offer not found');
      if (offer.status === 'CLOSED' || !offer.in_window) throw Errors.conflict('OFFER_CLOSED', 'This offer is closed');
      if (input.quantity > offer.max_per_booking) {
        throw Errors.unprocessable('TOO_MANY', `At most ${offer.max_per_booking} per booking`, [{ field: 'quantity', max: offer.max_per_booking }]);
      }
      const left = offer.capacity - offer.booked;
      if (input.quantity > left) throw Errors.conflict('SOLD_OUT', left > 0 ? `Only ${left} left` : 'Fully booked', [{ left }]);

      const kind = offer.kind as SeasonKind;
      const gift = kind === 'BISHARA' || kind === 'CHAMPION';
      if (!gift && input.recipients.length) throw Errors.unprocessable('NO_RECIPIENTS', 'This offer is not sent as a gift', [{ field: 'recipients' }]);
      if (input.recipients.length > input.quantity) {
        throw Errors.unprocessable('RECIPIENTS_OVER_QUANTITY', 'One basket per person', [{ field: 'recipients', max: input.quantity }]);
      }
      if (!gift && input.giftMessage) throw Errors.unprocessable('NO_GIFT_MESSAGE', 'This offer has no gift card', [{ field: 'giftMessage' }]);

      let occasion: string | null = null;
      let dueDate: string | null = null;
      if (kind === 'MADE_TO_ORDER') {
        if (!input.occasion || !(offer.occasions as string[]).includes(input.occasion)) {
          throw Errors.unprocessable('OCCASION_REQUIRED', 'Choose one of the maker’s occasions', [{ field: 'occasion', allowed: offer.occasions }]);
        }
        if (!input.dueDate) throw Errors.unprocessable('DUE_DATE_REQUIRED', 'Choose the date you need it', [{ field: 'dueDate' }]);
        const earliest = offer.earliest_due > offer.ws ? offer.earliest_due : offer.ws;
        if (input.dueDate < earliest || input.dueDate > offer.we) {
          throw Errors.unprocessable('DUE_DATE_OUT_OF_WINDOW', `Choose a date from ${earliest} to ${offer.we}`, [
            { field: 'dueDate', from: earliest, to: offer.we },
          ]);
        }
        occasion = input.occasion;
        dueDate = input.dueDate;
      } else if (input.occasion || input.dueDate) {
        throw Errors.unprocessable('NO_DUE_DATE', 'The farm sets the date for this offer', [{ field: input.occasion ? 'occasion' : 'dueDate' }]);
      }

      const recipients = input.recipients.map((r) => {
        const digits = r.phone?.replace(/\D/g, '') ?? '';
        return {
          name: r.name,
          city: r.city,
          phoneCiphertext: digits ? this.crypto.encrypt(r.phone!.replace(/\s/g, '')).toString('base64') : null,
          phoneLast4: digits ? digits.slice(-4) : null,
        };
      });
      const status = offer.status === 'READY' && kind !== 'MADE_TO_ORDER' ? 'READY' : 'BOOKED';
      const created = await this.db.one(
        `INSERT INTO season_bookings(offer_id, business_id, user_id, reference, quantity, unit_price_minor, total_minor, deposit_minor,
                                     payment_method, status, recipients, gift_message, occasion, due_date, buyer_note, ready_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, CASE WHEN $10 = 'READY' THEN now() END) RETURNING id`,
        [
          offer.id,
          offer.business_id,
          userId,
          await this.newReference(kind),
          input.quantity,
          offer.price_minor,
          offer.price_minor * input.quantity,
          offer.deposit_minor * input.quantity,
          input.paymentMethod,
          status,
          JSON.stringify(recipients),
          input.giftMessage || null,
          occasion,
          dueDate,
          input.note || null,
        ],
      );
      await this.db.exec(`UPDATE season_offers SET booked = booked + $2, updated_at = now() WHERE id = $1`, [offer.id, input.quantity]);
      await this.outbox.publish({
        type: 'season.booking.created',
        aggregateType: 'season_booking',
        aggregateId: created.id,
        payload: { bookingId: created.id, offerId: offer.id, businessId: offer.business_id, kind, quantity: input.quantity },
      });
      return created.id as string;
    });
    return this.getMine(actor, id);
  }

  async listMine(actor: Actor): Promise<SeasonBookingDto[]> {
    const userId = actor.user?.id;
    if (!userId) throw Errors.sessionRequired();
    const rows = await this.db.query(`SELECT * FROM season_bookings WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [userId]);
    return this.bookingDtos(rows, false);
  }

  async getMine(actor: Actor, bookingId: string): Promise<SeasonBookingDto> {
    const row = await this.mine(actor, bookingId);
    return (await this.bookingDtos([row], false))[0];
  }

  /** The visitor cancels before the work starts: the deposit comes back in full and the place goes back on sale. */
  async cancelMine(actor: Actor, bookingId: string): Promise<SeasonBookingDto> {
    await this.db.transaction(async () => {
      const row = await this.mine(actor, bookingId, true);
      if (row.status !== 'BOOKED') throw Errors.conflict('TOO_LATE_TO_CANCEL', 'The farm has started on this booking');
      await this.close(row, 'CANCELLED');
    });
    return this.getMine(actor, bookingId);
  }

  async setCare(actor: Actor, bookingId: string, input: CareInputDto): Promise<SeasonBookingDto> {
    await this.db.transaction(async () => {
      const row = await this.mine(actor, bookingId, true);
      const kind = await this.db.one(`SELECT kind FROM season_offers WHERE id = $1`, [row.offer_id]);
      if (kind.kind !== 'TANBEET') throw Errors.unprocessable('NO_CARE_CALENDAR', 'Only a Tanbeet kit has a care calendar');
      if (row.status === 'CANCELLED' || row.status === 'DECLINED') throw Errors.conflict('BOOKING_CLOSED', 'This booking is closed');
      await this.db.exec(
        input.done
          ? `UPDATE season_bookings SET care_done = (SELECT array_agg(DISTINCT s) FROM unnest(care_done || $2::text) s),
                    version = version + 1, updated_at = now() WHERE id = $1`
          : `UPDATE season_bookings SET care_done = array_remove(care_done, $2::text), version = version + 1, updated_at = now() WHERE id = $1`,
        [row.id, input.step],
      );
    });
    return this.getMine(actor, bookingId);
  }

  // ---------------------------------------------------------------------------------------------------- merchant

  async listManaged(actor: Actor, businessId: string): Promise<Array<SeasonOfferDto & { counts: Record<string, number> }>> {
    await this.access.requireBusiness(actor, businessId, 'offers.read');
    const rows = await this.db.query(
      `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id
        WHERE o.business_id = $1 ORDER BY (o.status = 'CLOSED'), o.window_start, o.created_at`,
      [businessId],
    );
    const counts = await this.db.query(
      `SELECT offer_id, status, count(*)::int AS n FROM season_bookings WHERE business_id = $1 GROUP BY offer_id, status`,
      [businessId],
    );
    const dtos = await this.offerDtos(rows);
    return dtos.map((d) => ({
      ...d,
      counts: Object.fromEntries(counts.filter((c) => c.offer_id === d.id).map((c) => [c.status, c.n])),
    }));
  }

  async createOffer(actor: Actor, businessId: string, input: OfferInputDto): Promise<SeasonOfferDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    if (input.depositMinor > input.priceMinor) throw Errors.unprocessable('DEPOSIT_OVER_PRICE', 'The deposit cannot be more than the price', [{ field: 'depositMinor' }]);
    if (input.windowEnd < input.windowStart) throw Errors.unprocessable('WINDOW_ORDER', 'The window ends before it starts', [{ field: 'windowEnd' }]);
    if (input.maxPerBooking > input.capacity) input.maxPerBooking = input.capacity;
    if (input.kind === 'MADE_TO_ORDER' && input.occasions.length === 0) {
      throw Errors.unprocessable('OCCASION_REQUIRED', 'Choose at least one occasion', [{ field: 'occasions' }]);
    }
    if (input.kind !== 'MADE_TO_ORDER' && input.occasions.length) throw Errors.unprocessable('NO_OCCASIONS', 'Only made-to-order offers take occasions', [{ field: 'occasions' }]);
    if (input.kind === 'CHAMPION') {
      if (!input.awardId) throw Errors.unprocessable('AWARD_REQUIRED', 'Champion dates need one of your awards', [{ field: 'awardId' }]);
      const award = await this.awards.activeOf(businessId, input.awardId);
      if (!award) throw Errors.unprocessable('AWARD_NOT_FOUND', 'Use a current award of this farm', [{ field: 'awardId' }]);
    } else if (input.awardId) {
      throw Errors.unprocessable('NO_AWARD', 'Only champion offers carry an award', [{ field: 'awardId' }]);
    }
    const id = await this.db.transaction(async () => {
      const row = await this.db.one(
        `INSERT INTO season_offers(business_id, kind, title_en, title_ar, unit_en, unit_ar, variety, price_minor, deposit_minor, capacity,
                                   max_per_booking, window_start, window_end, occasions, award_id, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [
          businessId,
          input.kind,
          input.title.en,
          input.title.ar ?? null,
          input.unit.en,
          input.unit.ar ?? null,
          input.variety ?? null,
          input.priceMinor,
          input.depositMinor,
          input.capacity,
          input.maxPerBooking,
          input.windowStart,
          input.windowEnd,
          input.occasions,
          input.awardId ?? null,
          access.userId,
        ],
      );
      await this.audit.record({
        action: 'season_offer.created',
        resourceType: 'season_offer',
        resourceId: row.id,
        actorUserId: access.userId,
        businessId,
        detail: { kind: input.kind, capacity: input.capacity, priceMinor: input.priceMinor, depositMinor: input.depositMinor },
      });
      return row.id as string;
    });
    return this.managedOffer(businessId, id);
  }

  async updateOffer(actor: Actor, businessId: string, offerId: string, input: OfferPatchDto): Promise<SeasonOfferDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    await this.db.transaction(async () => {
      const offer = await this.offerOf(businessId, offerId, true);
      if (offer.status === 'CLOSED') throw Errors.conflict('OFFER_CLOSED', 'This offer is closed');
      if (input.capacity !== undefined && input.capacity < offer.booked) {
        throw Errors.unprocessable('CAPACITY_BELOW_BOOKED', `${offer.booked} are already booked`, [{ field: 'capacity', min: offer.booked }]);
      }
      if (input.status && offer.status === 'READY' && input.status !== 'CLOSED') {
        throw Errors.conflict('OFFER_READY', 'This offer is already being delivered');
      }
      await this.db.exec(
        `UPDATE season_offers SET status = COALESCE($2, status), capacity = COALESCE($3, capacity),
                max_per_booking = LEAST(max_per_booking, COALESCE($3, capacity)), updated_at = now() WHERE id = $1`,
        [offerId, input.status ?? null, input.capacity ?? null],
      );
      await this.audit.record({
        action: 'season_offer.updated',
        resourceType: 'season_offer',
        resourceId: offerId,
        actorUserId: access.userId,
        businessId,
        detail: { ...input },
      });
    });
    return this.managedOffer(businessId, offerId);
  }

  /**
   * "Bishara is ready" (or "Kit sent", "Dates ready"): the farm picked the first rutab, cut the spathes or packed the
   * dates. Every booking waiting on the offer moves to READY at once and each visitor is told.
   */
  async markOfferReady(actor: Actor, businessId: string, offerId: string, input: ReadyInputDto): Promise<SeasonOfferDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const offer = await this.offerOf(businessId, offerId, true);
      if (offer.kind === 'MADE_TO_ORDER') throw Errors.unprocessable('ONE_BY_ONE', 'Made-to-order pieces are marked ready one by one');
      if (offer.status === 'CLOSED') throw Errors.conflict('OFFER_CLOSED', 'This offer is closed');
      if (offer.status === 'READY') return;
      const picked = input.pickedOn ?? (await this.db.one(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS d`)).d;
      await this.db.exec(`UPDATE season_offers SET status = 'READY', picked_on = $2, ready_at = now(), updated_at = now() WHERE id = $1`, [offerId, picked]);
      const moved = await this.db.query(
        `UPDATE season_bookings SET status = 'READY', ready_at = now(), version = version + 1, updated_at = now()
          WHERE offer_id = $1 AND status = 'BOOKED' RETURNING *`,
        [offerId],
      );
      for (const b of moved) await this.publish('season.booking.ready', b, { kind: offer.kind, pickedOn: picked });
      await this.audit.record({
        action: 'season_offer.ready',
        resourceType: 'season_offer',
        resourceId: offerId,
        actorUserId: access.userId,
        businessId,
        detail: { pickedOn: picked, bookings: moved.length },
      });
    });
    return this.managedOffer(businessId, offerId);
  }

  async deliverAll(actor: Actor, businessId: string, offerId: string): Promise<{ delivered: number }> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    return this.db.transaction(async () => {
      const offer = await this.offerOf(businessId, offerId, true);
      const done = await this.db.query(
        `UPDATE season_bookings SET status = 'DELIVERED', delivered_at = now(), version = version + 1, updated_at = now()
          WHERE offer_id = $1 AND status = 'READY' RETURNING *`,
        [offerId],
      );
      for (const b of done) await this.publish('season.booking.delivered', b, { kind: offer.kind });
      return { delivered: done.length };
    });
  }

  async listManagedBookings(actor: Actor, businessId: string, q: BookingsQueryDto): Promise<SeasonBookingDto[]> {
    await this.access.requireBusiness(actor, businessId, 'orders.read');
    const rows = await this.db.query(
      `SELECT * FROM season_bookings WHERE business_id = $1 AND ($2::uuid IS NULL OR offer_id = $2) AND ($3::text IS NULL OR status = $3)
        ORDER BY created_at DESC LIMIT $4`,
      [businessId, q.offerId ?? null, q.status ?? null, q.limit],
    );
    return this.bookingDtos(rows, true);
  }

  async getManagedBooking(actor: Actor, businessId: string, bookingId: string): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.read');
    const row = await this.bookingOf(businessId, bookingId);
    return (await this.bookingDtos([row], true))[0];
  }

  async accept(actor: Actor, businessId: string, bookingId: string, input: AcceptInputDto): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const b = await this.bookingOf(businessId, bookingId, true);
      await this.requireMadeToOrder(b);
      if (b.status !== 'BOOKED') throw Errors.conflict('NOT_WAITING', 'This order was already answered');
      if (input.dueDate) {
        const ok = await this.db.one(`SELECT $1::date >= ${TODAY} AS ok`, [input.dueDate]);
        if (!ok.ok) throw Errors.unprocessable('DUE_DATE_PAST', 'Choose a date from today', [{ field: 'dueDate' }]);
      }
      const row = await this.db.one(
        `UPDATE season_bookings SET status = 'ACCEPTED', accepted_at = now(), due_date = COALESCE($2::date, due_date),
                made_by = COALESCE($3, made_by), maker_note = COALESCE($4, maker_note), version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [b.id, input.dueDate ?? null, input.madeBy ?? null, input.note ?? null],
      );
      await this.publish('season.booking.accepted', row, { kind: 'MADE_TO_ORDER', dueDate: dateText(row.due_date) });
    });
    return this.getManagedBooking(actor, businessId, bookingId);
  }

  async decline(actor: Actor, businessId: string, bookingId: string, input: DeclineInputDto): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const b = await this.bookingOf(businessId, bookingId, true);
      await this.requireMadeToOrder(b);
      if (b.status !== 'BOOKED') throw Errors.conflict('NOT_WAITING', 'This order was already answered');
      if (input.note) await this.db.exec(`UPDATE season_bookings SET maker_note = $2 WHERE id = $1`, [b.id, input.note]);
      await this.close(b, 'DECLINED');
    });
    return this.getManagedBooking(actor, businessId, bookingId);
  }

  async progress(actor: Actor, businessId: string, bookingId: string, input: ProgressInputDto): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const b = await this.bookingOf(businessId, bookingId, true);
      await this.requireMadeToOrder(b);
      if (b.status !== 'ACCEPTED') throw Errors.conflict('NOT_IN_PROGRESS', 'Accept the order first');
      const row = await this.db.one(
        `UPDATE season_bookings SET progress_photo_url = $2, progress_note = $3, progress_at = now(), version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [b.id, input.photoUrl, input.note ?? null],
      );
      await this.publish('season.booking.progress', row, { kind: 'MADE_TO_ORDER' });
    });
    return this.getManagedBooking(actor, businessId, bookingId);
  }

  async markBookingReady(actor: Actor, businessId: string, bookingId: string): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const b = await this.bookingOf(businessId, bookingId, true);
      await this.requireMadeToOrder(b);
      if (b.status !== 'ACCEPTED') throw Errors.conflict('NOT_IN_PROGRESS', 'Accept the order first');
      const row = await this.db.one(
        `UPDATE season_bookings SET status = 'READY', ready_at = now(), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
        [b.id],
      );
      await this.publish('season.booking.ready', row, { kind: 'MADE_TO_ORDER' });
    });
    return this.getManagedBooking(actor, businessId, bookingId);
  }

  async deliver(actor: Actor, businessId: string, bookingId: string): Promise<SeasonBookingDto> {
    await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    await this.db.transaction(async () => {
      const b = await this.bookingOf(businessId, bookingId, true);
      if (b.status !== 'READY') throw Errors.conflict('NOT_READY', 'Mark it ready first');
      const row = await this.db.one(
        `UPDATE season_bookings SET status = 'DELIVERED', delivered_at = now(), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
        [b.id],
      );
      const kind = await this.db.one(`SELECT kind FROM season_offers WHERE id = $1`, [b.offer_id]);
      await this.publish('season.booking.delivered', row, { kind: kind.kind });
    });
    return this.getManagedBooking(actor, businessId, bookingId);
  }

  // ---------------------------------------------------------------------------------------------------- helpers

  private async mine(actor: Actor, bookingId: string, lock = false): Promise<Row> {
    const userId = actor.user?.id;
    if (!userId) throw Errors.sessionRequired();
    const row = isUuid(bookingId)
      ? await this.db.maybeOne(`SELECT * FROM season_bookings WHERE id = $1 AND user_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [bookingId, userId])
      : null;
    if (!row) throw Errors.notFound('Booking not found');
    return row;
  }

  private async offerOf(businessId: string, offerId: string, lock = false): Promise<Row> {
    const row = isUuid(offerId)
      ? await this.db.maybeOne(`SELECT * FROM season_offers WHERE id = $1 AND business_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [offerId, businessId])
      : null;
    if (!row) throw Errors.notFound('Offer not found');
    return row;
  }

  private async bookingOf(businessId: string, bookingId: string, lock = false): Promise<Row> {
    const row = isUuid(bookingId)
      ? await this.db.maybeOne(`SELECT * FROM season_bookings WHERE id = $1 AND business_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [bookingId, businessId])
      : null;
    if (!row) throw Errors.notFound('Booking not found');
    return row;
  }

  private async requireMadeToOrder(b: Row): Promise<void> {
    const o = await this.db.one(`SELECT kind FROM season_offers WHERE id = $1`, [b.offer_id]);
    if (o.kind !== 'MADE_TO_ORDER') throw Errors.unprocessable('WHOLE_OFFER', 'This booking is fulfilled with its offer');
  }

  /** Cancel or decline: full (simulated) refund of the deposit, and the places go back on sale. */
  private async close(b: Row, status: 'CANCELLED' | 'DECLINED'): Promise<void> {
    const row = await this.db.one(
      `UPDATE season_bookings SET status = $2, closed_at = now(), refunded_minor = deposit_minor, version = version + 1, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [b.id, status],
    );
    await this.db.exec(`UPDATE season_offers SET booked = GREATEST(booked - $2, 0), updated_at = now() WHERE id = $1`, [b.offer_id, b.quantity]);
    if (status === 'DECLINED') await this.publish('season.booking.declined', row, { kind: 'MADE_TO_ORDER', refundedMinor: row.refunded_minor });
  }

  private async publish(type: string, b: Row, extra: Record<string, unknown>): Promise<void> {
    await this.outbox.publish({
      type,
      aggregateType: 'season_booking',
      aggregateId: b.id,
      aggregateVersion: b.version,
      payload: { bookingId: b.id, userId: b.user_id, businessId: b.business_id, reference: b.reference, ...extra },
    });
  }

  private async newReference(kind: SeasonKind): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const bytes = randomBytes(6);
      const ref = `${REF_PREFIX[kind]}-${Array.from(bytes, (x) => REF_ALPHABET[x % REF_ALPHABET.length]).join('')}`;
      const taken = await this.db.maybeOne(`SELECT 1 AS x FROM season_bookings WHERE reference = $1`, [ref]);
      if (!taken) return ref;
    }
    throw Errors.unavailable('REFERENCE_UNAVAILABLE', 'Try again');
  }

  private async managedOffer(businessId: string, offerId: string): Promise<SeasonOfferDto> {
    const row = await this.db.one(
      `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1 AND o.business_id = $2`,
      [offerId, businessId],
    );
    return (await this.offerDtos([row]))[0];
  }

  private async offerDtos(rows: Row[]): Promise<SeasonOfferDto[]> {
    const awardIds = [...new Set(rows.map((r) => r.award_id).filter(Boolean))] as string[];
    const awards = await this.awards.byIds(awardIds);
    return rows.map((r) => {
      const status = r.status as SeasonOfferDto['status'];
      const left = Math.max(0, r.capacity - r.booked);
      return {
        id: r.id,
        businessId: r.business_id,
        business: { name: loc(r.b_name_en, r.b_name_ar), category: r.b_category, regionId: r.b_region_id },
        kind: r.kind,
        title: loc(r.title_en, r.title_ar),
        unit: loc(r.unit_en, r.unit_ar),
        variety: r.variety ?? null,
        priceMinor: r.price_minor,
        depositMinor: r.deposit_minor,
        capacity: r.capacity,
        booked: r.booked,
        left,
        maxPerBooking: r.max_per_booking,
        windowStart: r.ws,
        windowEnd: r.we,
        occasions: r.occasions ?? [],
        award: r.award_id ? (awards.get(r.award_id) ?? null) : null,
        status,
        pickedOn: r.picked ?? null,
        readyAt: iso(r.ready_at),
        bookable: (status === 'OPEN' || status === 'READY') && r.in_window === true && left > 0 && r.b_status === 'VERIFIED',
      };
    });
  }

  private async bookingDtos(rows: Row[], merchant: boolean): Promise<SeasonBookingDto[]> {
    if (rows.length === 0) return [];
    const offerIds = [...new Set(rows.map((r) => r.offer_id))];
    const offers = await this.db.query(
      `SELECT ${OFFER_SELECT} FROM season_offers o JOIN businesses b ON b.id = o.business_id WHERE o.id = ANY($1::uuid[])`,
      [offerIds],
    );
    const offerById = new Map((await this.offerDtos(offers)).map((o) => [o.id, o]));
    const names = merchant
      ? new Map(
          (await this.db.query(`SELECT id, display_name FROM users WHERE id = ANY($1::uuid[])`, [[...new Set(rows.map((r) => r.user_id))]])).map((u) => [
            u.id,
            u.display_name as string,
          ]),
        )
      : null;
    return rows.map((r) => {
      const recipients = ((r.recipients ?? []) as Array<{ name: string; city: string; phoneCiphertext: string | null; phoneLast4: string | null }>).map(
        (x): RecipientDto => {
          const dto: RecipientDto = { name: x.name, city: x.city, phoneLast4: x.phoneLast4 ?? null };
          if (merchant) dto.phone = x.phoneCiphertext ? this.crypto.decrypt(Buffer.from(x.phoneCiphertext, 'base64')) : null;
          return dto;
        },
      );
      const closed = r.status === 'CANCELLED' || r.status === 'DECLINED';
      const dto: SeasonBookingDto = {
        id: r.id,
        reference: r.reference,
        offer: offerById.get(r.offer_id)!,
        businessId: r.business_id,
        quantity: r.quantity,
        unitPriceMinor: r.unit_price_minor,
        totalMinor: r.total_minor,
        depositMinor: r.deposit_minor,
        balanceMinor: closed ? 0 : r.total_minor - r.deposit_minor,
        refundedMinor: r.refunded_minor,
        paymentMethod: r.payment_method,
        status: r.status,
        recipients,
        giftMessage: r.gift_message ?? null,
        occasion: r.occasion ?? null,
        dueDate: dateText(r.due_date),
        note: r.buyer_note ?? null,
        makerNote: r.maker_note ?? null,
        madeBy: r.made_by ?? null,
        progress: r.progress_photo_url ? { photoUrl: r.progress_photo_url, note: r.progress_note ?? null, at: iso(r.progress_at)! } : null,
        careDone: r.care_done ?? [],
        depositPaidAt: iso(r.deposit_paid_at)!,
        acceptedAt: iso(r.accepted_at),
        readyAt: iso(r.ready_at),
        deliveredAt: iso(r.delivered_at),
        closedAt: iso(r.closed_at),
        createdAt: iso(r.created_at)!,
        version: r.version,
        isSimulated: true,
      };
      if (names) dto.customer = { displayName: names.get(r.user_id) ?? 'Visitor' };
      return dto;
    });
  }
}
