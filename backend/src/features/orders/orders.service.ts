import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { BusinessesService } from '../businesses/businesses.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { lineRefundableMinor, remainingRefundableMinor } from '../refunds/refund-allocation';
import { CAPACITY_STATUSES, REFUNDABLE_ATTEMPT_STATUSES } from '../refunds/refund.types';
import {
  BoxChildTermsSnapshot,
  CONSOLIDATED_BOX_MODES,
  FinancialStatus,
  FulfillmentMode,
  FulfillmentStatus,
  OrderDto,
  OrderLineDto,
  OrderStatus,
  OrderTermsSnapshot,
  ReceiptDto,
  ReceiptRefundDto,
  StampStatus,
  toFulfillmentView,
  toOrderLineDto,
} from './orders.types';
import { Assurance, MoneySummary, PaymentMethod, RemoteFulfillmentSnapshot, SaleLineSnapshot } from './sale-snapshot';

const PAYMENT_METHODS: ReadonlySet<string> = new Set<PaymentMethod>(['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'APPLE_PAY', 'GOOGLE_PAY', 'DEMO_WALLET']);

/** Everything the finalization transaction knows about a paid sale; orders never reads the checkout tables. */
export interface PaidSaleInput {
  checkoutId: string;
  regionId: string;
  businessId: string;
  branchId: string;
  channel: 'IN_STORE' | 'ONLINE' | 'BOX';
  customerUserId: string | null;
  guestSessionId: string | null;
  payment: {
    attemptId: string;
    method: PaymentMethod;
    assurance: Assurance;
    amountMinor: number;
    isSimulated: boolean;
    providerReference: string | null;
    terminalReference: string | null;
    tenderedMinor: number | null;
  };
  lines: Array<{
    checkoutLineId: string;
    variantId: string;
    quantity: number;
    paidAllocationMinor: number;
    taxIncludedMinor: number;
    snapshot: SaleLineSnapshot;
    /** Liwa Box lines: the merchant's agreed payout for the line (not the buyer allocation). */
    merchantPayoutMinor?: number | null;
  }>;
  money: MoneySummary;
  seller: OrderTermsSnapshot['seller'];
  taxLabel: string;
  appliedOffers: unknown[];
  /** In-person handover confirmed in the same command (manual sale): the order is created COMPLETED. */
  handover: { actorUserId: string; evidence: Record<string, unknown> } | null;
  /** ONLINE orders (BE-025): remote pickup/delivery chosen at the intent; absent = in-person HANDOVER. */
  fulfillment?: RemoteFulfillmentSnapshot | null;
  /**
   * Liwa Box child order (BE-031, channel BOX): one merchant's share of a paid box. The order total is this merchant's
   * merchandise allocation (a part of the payment); `fulfillment` carries the destination only for SPLIT_SHIPPING
   * (consolidated children get hub instructions, never the customer address).
   */
  box?: { orderGroupId: string; terms: BoxChildTermsSnapshot } | null;
}

export interface CreatedOrder {
  orderId: string;
  reference: string;
  status: OrderStatus;
  completedAt: Date | null;
  version: number;
}

export interface FulfillmentCommand {
  toStatus: Exclude<OrderStatus, 'CONFIRMED'>;
  carrierReference?: string;
  pickupToken?: string;
  evidence?: string;
  reason?: string;
}

/** Allowed fulfillment transitions (06-AIRPAY §3). COMPLETED and CANCELLED are terminal. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  CONFIRMED: ['PREPARING', 'READY', 'COMPLETED', 'CANCELLED'],
  PREPARING: ['READY', 'COMPLETED', 'CANCELLED'],
  READY: ['SHIPPED', 'COMPLETED', 'CANCELLED'],
  SHIPPED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};
const FULFILLMENT_STATUS_FOR: Partial<Record<OrderStatus, FulfillmentStatus>> = {
  PREPARING: 'PREPARING',
  READY: 'READY',
  SHIPPED: 'SHIPPED',
  COMPLETED: 'DELIVERED',
};
const ORDER_STATUSES: OrderStatus[] = ['CONFIRMED', 'PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED'];
const PASSPORT_CONSUMER = 'passport.purchase-stamps';
const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Who an order projection is built for. OPERATOR = assigned Liwa Box hub operator (BE-031): no child contact data. */
export type OrderViewer = { kind: 'CUSTOMER'; userId: string } | { kind: 'GUEST' } | { kind: 'MERCHANT' } | { kind: 'OPERATOR' };
type Viewer = OrderViewer;

function newReference(): string {
  const bytes = randomBytes(10);
  let out = 'LW-';
  for (const b of bytes) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return out;
}

/**
 * Merchant orders, lines, fulfillment and receipts (BE-015). Owns `orders`, `order_lines`,
 * `order_payment_allocations`, `order_status_events`, `fulfillments` (receipt claims live in ReceiptClaimsService).
 *
 * An order exists only after a positive payment is applied: `createForPaidSale` is called exclusively from the
 * payments finalization transaction (UNIQUE(checkout_id,business_id) backs "one payment → one order"). The order
 * lifecycle is separate from financial/refund state. Receipts are projections of the frozen order snapshot
 * (`order_lines.snapshot`, `orders.terms_snapshot`) and survive later catalog/profile edits.
 *
 * Documented read-only cross-feature reads (guide §3 rule 2): `stamps`, `passport_programs` and the
 * passport consumer's `consumer_inbox` rows (loyalty status projection), `reviews` (canReview), `refunds`/`refund_lines`
 * (receipt refund history, merchant refund capacity) and `payment_attempts` (the captured attempt bounding refund
 * capacity). This feature never writes them; refund capacity uses the refunds feature's pure allocation functions.
 *
 * Exported for later builders (refunds BE-020, online orders BE-025): `createForPaidSale`, `lockOrder`,
 * `getOrderRecord`, `setFinancialStatus`, `ordersForCheckout`, `stampStatuses`, `hydrate`.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly businesses: BusinessesService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  // ------------------------------------------------------------------------------------------ finalization

  /**
   * Creates the single merchant order of a paid checkout with immutable lines, payment allocation, status evidence,
   * fulfillment record and outbox events (`order.confirmed`, plus `order.completed` when handover is confirmed).
   * MUST run inside the caller's finalization transaction after the checkout row is locked.
   */
  async createForPaidSale(input: PaidSaleInput): Promise<CreatedOrder> {
    if (!this.db.inTransaction()) throw new Error('createForPaidSale must join the finalization transaction');
    if (!input.lines.length) throw new Error('A paid sale needs at least one line');
    const merchandise = input.lines.reduce((s, l) => s + l.paidAllocationMinor, 0);
    const tax = input.lines.reduce((s, l) => s + l.taxIncludedMinor, 0);
    const total = merchandise + input.money.deliveryMinor + input.money.feeMinor;
    const box = input.channel === 'BOX' ? (input.box ?? null) : null;
    if (input.channel === 'BOX' && !box) throw new Error('A box child order needs its order group and terms');
    // A box child is one merchant's share of the payment; any other order is the whole payment.
    const paymentCovers = box ? total <= input.payment.amountMinor : total === input.payment.amountMinor;
    if (total !== input.money.totalMinor || !paymentCovers || total <= 0) {
      throw new Error('Paid sale totals do not reconcile with the applied payment');
    }
    const completed = !!input.handover;
    const change = input.payment.tenderedMinor !== null ? input.payment.tenderedMinor - total : null;
    const terms: OrderTermsSnapshot = {
      schemaVersion: 1,
      seller: input.seller,
      taxLabel: input.taxLabel,
      money: input.money,
      payment: {
        attemptId: input.payment.attemptId,
        method: input.payment.method,
        assurance: input.payment.assurance,
        isSimulated: input.payment.isSimulated,
        providerReference: input.payment.providerReference,
        terminalReference: input.payment.terminalReference,
        tenderedMinor: input.payment.tenderedMinor,
        changeMinor: change,
      },
      appliedOffers: input.appliedOffers,
      ...(box ? { campaign: box.terms } : {}),
    };

    let order: Row | null = null;
    for (let i = 0; i < 5 && !order; i++) {
      order = await this.db.maybeOne(
        `INSERT INTO orders(checkout_id, business_id, branch_id, customer_user_id, guest_session_id, reference, channel, status,
                            merchandise_minor, delivery_minor, fee_minor, tax_included_minor, total_minor, completed_at, assurance, terms_snapshot,
                            order_group_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, CASE WHEN $8 = 'COMPLETED' THEN now() END, $14,$15,$16)
         ON CONFLICT (reference) DO NOTHING
         RETURNING id, reference, status, completed_at, version`,
        [
          input.checkoutId,
          input.businessId,
          input.branchId,
          input.customerUserId,
          input.customerUserId ? null : input.guestSessionId,
          newReference(),
          input.channel,
          completed ? 'COMPLETED' : 'CONFIRMED',
          merchandise,
          input.money.deliveryMinor,
          input.money.feeMinor,
          tax,
          total,
          input.payment.assurance,
          JSON.stringify(terms),
          box?.orderGroupId ?? null,
        ],
      );
    }
    if (!order) throw new Error('Could not allocate a unique order reference');

    for (const l of input.lines) {
      await this.db.exec(
        `INSERT INTO order_lines(order_id, checkout_line_id, variant_id, quantity, paid_minor, tax_included_minor, snapshot, merchant_payout_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [order.id, l.checkoutLineId, l.variantId, l.quantity, l.paidAllocationMinor, l.taxIncludedMinor, JSON.stringify(l.snapshot), l.merchantPayoutMinor ?? null],
      );
    }
    await this.db.exec(`INSERT INTO order_payment_allocations(payment_attempt_id, order_id, amount_minor) VALUES ($1,$2,$3)`, [
      input.payment.attemptId,
      order.id,
      total,
    ]);
    await this.db.exec(
      `INSERT INTO order_status_events(order_id, actor_user_id, from_status, to_status, source_key, evidence)
       VALUES ($1,$2,NULL,'CONFIRMED',$3,$4)`,
      [
        order.id,
        input.handover?.actorUserId ?? null,
        `order:${order.id}:CONFIRMED`,
        JSON.stringify({ paymentAttemptId: input.payment.attemptId, assurance: input.payment.assurance, method: input.payment.method }),
      ],
    );
    if (input.handover) {
      await this.db.exec(
        `INSERT INTO order_status_events(order_id, actor_user_id, from_status, to_status, source_key, evidence)
         VALUES ($1,$2,'CONFIRMED','COMPLETED',$3,$4)`,
        [order.id, input.handover.actorUserId, `order:${order.id}:COMPLETED`, JSON.stringify({ handover: true, ...input.handover.evidence })],
      );
    }
    const directToCustomer = input.channel === 'ONLINE' || box?.terms.fulfillmentMode === 'SPLIT_SHIPPING';
    const remote = !completed && directToCustomer ? (input.fulfillment ?? null) : null;
    const mode: FulfillmentMode = box?.terms.fulfillmentMode ?? remote?.mode ?? 'HANDOVER';
    const blob = (b64: string | null | undefined) => (b64 ? Buffer.from(b64, 'base64') : null);
    await this.db.exec(
      `INSERT INTO fulfillments(order_id, mode, status, delivered_at, evidence, address_encrypted, contact_encrypted)
       VALUES ($1,$2,$3, CASE WHEN $3 = 'DELIVERED' THEN now() END, $4, $5, $6)`,
      [
        order.id,
        mode,
        completed ? 'DELIVERED' : 'PENDING',
        JSON.stringify(completed ? { handoverConfirmedBy: input.handover!.actorUserId } : {}),
        blob(remote?.addressCiphertext),
        blob(remote?.contactCiphertext),
      ],
    );

    const base = {
      orderId: order.id,
      checkoutId: input.checkoutId,
      businessId: input.businessId,
      branchId: input.branchId,
      regionId: input.regionId,
      customerUserId: input.customerUserId,
      channel: input.channel,
      ...(box ? { orderGroupId: box.orderGroupId } : {}),
    };
    await this.outbox.publish({
      type: 'order.confirmed',
      aggregateType: 'order',
      aggregateId: order.id,
      aggregateVersion: order.version,
      payload: { ...base, totalMinor: total },
    });
    if (completed) {
      await this.outbox.publish({
        type: 'order.completed',
        aggregateType: 'order',
        aggregateId: order.id,
        aggregateVersion: order.version,
        payload: {
          ...base,
          assurance: input.payment.assurance,
          eligibleMerchandiseMinor: merchandise,
          totalMinor: total,
          completedAt: new Date(order.completed_at).toISOString(),
        },
      });
    }
    return {
      orderId: order.id,
      reference: order.reference,
      status: order.status,
      completedAt: order.completed_at ? new Date(order.completed_at) : null,
      version: order.version,
    };
  }

  // ------------------------------------------------------------------------------------------ reads

  /** getOrder: the claimed owner, the bound guest session (until claimed) or branch-scoped staff with orders.read. */
  async getForActor(actor: Actor, orderId: string): Promise<OrderDto> {
    const { row, viewer } = await this.loadVisible(actor, orderId);
    return (await this.hydrate([row], viewer, actor.user?.locale ?? 'en'))[0];
  }

  /** getReceipt: immutable receipt projection plus refund history (method, branch, refund reasons: B4). */
  async getReceipt(actor: Actor, orderId: string): Promise<ReceiptDto> {
    const { row, viewer } = await this.loadVisible(actor, orderId);
    const [order] = await this.hydrate([row], viewer, actor.user?.locale ?? 'en');
    const terms = (row.terms_snapshot ?? {}) as Partial<OrderTermsSnapshot>;
    const seller = await this.businesses.load(row.business_id);
    if (terms.seller?.nameEn) seller.name = terms.seller.nameAr ? { en: terms.seller.nameEn, ar: terms.seller.nameAr } : { en: terms.seller.nameEn };
    const refunds = await this.db.query(
      `SELECT id, amount_minor, status, reason, confirmed_at FROM refunds WHERE order_id = $1 ORDER BY created_at, id`,
      [row.id],
    );
    const receipt: ReceiptDto = {
      order,
      issuedAt: new Date(row.created_at).toISOString(),
      seller,
      refunds: refunds.map((r) => {
        const out: ReceiptRefundDto = { refundId: r.id, amountMinor: r.amount_minor, status: r.status, reason: String(r.reason ?? '').slice(0, 1000) };
        if (r.confirmed_at) out.confirmedAt = new Date(r.confirmed_at).toISOString();
        return out;
      }),
      isDemo: true,
    };
    if (terms.taxLabel) receipt.taxLabel = terms.taxLabel.slice(0, 100);
    if (order.paymentMethod) receipt.paymentMethod = order.paymentMethod;
    const branchName =
      terms.seller?.branchName ||
      (await this.db.maybeOne<{ name: string }>(`SELECT name FROM branches WHERE id = $1`, [row.branch_id]))?.name;
    if (branchName) receipt.branchName = String(branchName).slice(0, 300);
    return receipt;
  }

  /** listMyOrders: own paid orders, newest first. */
  async listMine(actor: Actor, page: { cursor?: string; limit: number }) {
    const userId = requireUserId(actor);
    const c = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT o.*, b.region_id, ${cursorAtSql('o.created_at')} AS cursor_at
         FROM orders o JOIN businesses b ON b.id = o.business_id
        WHERE o.customer_user_id = $1 AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2::timestamptz, $3::uuid))
        ORDER BY o.created_at DESC, o.id DESC LIMIT $4`,
      [userId, c?.at ?? null, c?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    return { items: await this.hydrate(p.rows, { kind: 'CUSTOMER', userId }, actor.user?.locale ?? 'en'), nextCursor: p.nextCursor };
  }

  /**
   * listMerchantOrders: branch-scoped merchant view (members limited to some branches see only those), optionally one
   * sales channel (B6: IN_STORE counter sales, ONLINE orders or BOX Liwa Box child orders).
   */
  async listForBusiness(
    actor: Actor,
    businessId: string,
    query: { status?: string; branchId?: string; channel?: 'IN_STORE' | 'ONLINE' | 'BOX'; cursor?: string; limit: number },
  ) {
    const access = await this.access.requireBusiness(actor, businessId, 'orders.read', { branchId: query.branchId });
    let statuses: string[] | null = null;
    if (query.status) {
      statuses = [...new Set(query.status.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))];
      if (!statuses.length || statuses.some((s) => !ORDER_STATUSES.includes(s as OrderStatus))) {
        throw Errors.validation('Unknown order status filter', [{ field: 'status', allowed: ORDER_STATUSES }]);
      }
    }
    const branches = query.branchId ? [query.branchId] : access.allBranches ? null : access.branchIds;
    const c = readCursor(query.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT o.*, b.region_id, ${cursorAtSql('o.created_at')} AS cursor_at
         FROM orders o JOIN businesses b ON b.id = o.business_id
        WHERE o.business_id = $1 AND ($2::uuid[] IS NULL OR o.branch_id = ANY($2::uuid[]))
          AND ($3::text[] IS NULL OR o.status = ANY($3::text[]))
          AND ($4::timestamptz IS NULL OR (o.created_at, o.id) < ($4::timestamptz, $5::uuid))
          AND ($7::text IS NULL OR o.channel = $7::text)
        ORDER BY o.created_at DESC, o.id DESC LIMIT $6`,
      [access.businessId, branches, statuses, c?.at ?? null, c?.id ?? null, query.limit + 1, query.channel ?? null],
    );
    const p = pageOf(rows, query.limit);
    return { items: await this.hydrate(p.rows, { kind: 'MERCHANT' }, actor.user?.locale ?? 'en'), nextCursor: p.nextCursor };
  }

  /** Batched {@link ordersForCheckout}: checkout id → its orders (ordered by id), for list projections. */
  async ordersForCheckouts(checkoutIds: string[]): Promise<Map<string, Array<{ id: string; status: OrderStatus }>>> {
    const ids = [...new Set(checkoutIds)].filter(isUuid);
    const out = new Map<string, Array<{ id: string; status: OrderStatus }>>();
    if (!ids.length) return out;
    const rows = await this.db.query(`SELECT id, checkout_id, status FROM orders WHERE checkout_id = ANY($1::uuid[]) ORDER BY id`, [ids]);
    for (const r of rows) out.set(r.checkout_id, [...(out.get(r.checkout_id) ?? []), { id: r.id, status: r.status }]);
    return out;
  }

  /** Orders created for a checkout (one per merchant), for checkout projections and receipt claims. */
  async ordersForCheckout(checkoutId: string): Promise<Array<{ id: string; status: OrderStatus; customerUserId: string | null; reference: string }>> {
    if (!isUuid(checkoutId)) return [];
    const rows = await this.db.query(`SELECT id, status, customer_user_id, reference FROM orders WHERE checkout_id = $1 ORDER BY id`, [checkoutId]);
    return rows.map((r) => ({ id: r.id, status: r.status, customerUserId: r.customer_user_id, reference: r.reference }));
  }

  /**
   * Loyalty projection per order (Order.stampStatus): UNCLAIMED until a verified owner exists; PENDING_FULFILLMENT
   * until COMPLETED; AWARDED/REVERSED from the passport's stamps; INELIGIBLE when cancelled, when the region has no
   * active program, or when the passport consumer already evaluated the latest completion/claim event without
   * awarding; otherwise PENDING_SYNC (event not processed yet — "passport updating").
   */
  async stampStatuses(orderIds: string[]): Promise<Map<string, StampStatus>> {
    const ids = [...new Set(orderIds)].filter(isUuid);
    const out = new Map<string, StampStatus>();
    if (!ids.length) return out;
    const rows = await this.db.query(
      `SELECT o.id, o.status, o.customer_user_id,
              EXISTS (SELECT 1 FROM stamps s WHERE s.order_id = o.id AND s.status = 'ACTIVE') AS has_active,
              EXISTS (SELECT 1 FROM stamps s WHERE s.order_id = o.id AND s.status = 'REVERSED') AS has_reversed,
              EXISTS (SELECT 1 FROM passport_programs p WHERE p.region_id = b.region_id AND p.active) AS has_program,
              (SELECT EXISTS (SELECT 1 FROM consumer_inbox ci WHERE ci.event_id = le.id AND ci.consumer_name = $2)
                 FROM outbox_events le
                WHERE le.aggregate_type = 'order' AND le.aggregate_id = o.id AND le.event_type IN ('order.completed','order.claimed')
                ORDER BY le.created_at DESC, le.id DESC LIMIT 1) AS evaluated
         FROM orders o JOIN businesses b ON b.id = o.business_id
        WHERE o.id = ANY($1::uuid[])`,
      [ids, PASSPORT_CONSUMER],
    );
    for (const r of rows) {
      let s: StampStatus;
      if (!r.customer_user_id) s = 'UNCLAIMED';
      else if (r.status === 'CANCELLED') s = r.has_active ? 'AWARDED' : 'INELIGIBLE';
      else if (r.has_active) s = 'AWARDED';
      else if (r.has_reversed) s = 'REVERSED';
      else if (r.status !== 'COMPLETED') s = 'PENDING_FULFILLMENT';
      else if (!r.has_program || r.evaluated) s = 'INELIGIBLE';
      else s = 'PENDING_SYNC';
      out.set(r.id, s);
    }
    return out;
  }

  /** Builds OpenAPI Order DTOs for already-authorized order rows (lines, fulfillment, loyalty, review hint). */
  async hydrate(rows: Row[], viewer: Viewer, locale: 'en' | 'ar' = 'en'): Promise<OrderDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id as string);
    const lines = await this.db.query(`SELECT * FROM order_lines WHERE order_id = ANY($1::uuid[]) ORDER BY created_at, id`, [ids]);
    const fulfillments = await this.db.query(`SELECT * FROM fulfillments WHERE order_id = ANY($1::uuid[])`, [ids]);
    const stamps = await this.stampStatuses(ids);
    // order_id -> review id. Any review blocks a second one; only the author's own review id is ever exposed.
    const reviews =
      viewer.kind === 'CUSTOMER'
        ? new Map(
            (await this.db.query(`SELECT order_id, id, user_id FROM reviews WHERE order_id = ANY($1::uuid[])`, [ids])).map((r) => [
              r.order_id as string,
              { id: r.id as string, userId: r.user_id as string },
            ]),
          )
        : new Map<string, { id: string; userId: string }>();
    // B7: members (and owners) of a business cannot review it, so they never get the review prompt either.
    const affiliated = viewer.kind === 'CUSTOMER' ? new Set(await this.access.affiliatedBusinessIds(viewer.userId)) : new Set<string>();
    const capacity = viewer.kind === 'MERCHANT' ? await this.refundCapacities(rows, lines) : null;
    return rows.map((o) => {
      const cap = capacity?.get(o.id);
      const own: OrderLineDto[] = lines
        .filter((l) => l.order_id === o.id)
        .map((l) => {
          const dto: OrderLineDto = toOrderLineDto(l, o.business_id, locale);
          if (cap) dto.refundableMinor = Math.min(cap.lines.get(l.id) ?? 0, cap.orderMinor);
          return dto;
        });
      const discount = own.reduce((s, l) => s + l.discountMinor, 0);
      let subtotal = own.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
      if (subtotal - discount !== o.merchandise_minor) subtotal = o.merchandise_minor + discount;
      const money: MoneySummary = {
        currency: 'AED',
        subtotalMinor: subtotal,
        discountMinor: discount,
        deliveryMinor: o.delivery_minor,
        feeMinor: o.fee_minor,
        taxIncludedMinor: o.tax_included_minor,
        totalMinor: o.total_minor,
      };
      const dto: OrderDto = {
        id: o.id,
        reference: o.reference,
        businessId: o.business_id,
        checkoutId: o.checkout_id,
        channel: o.channel,
        status: o.status,
        financialStatus: o.financial_status,
        lines: own,
        money,
        assurance: o.assurance,
        stampStatus: stamps.get(o.id) ?? 'PENDING_SYNC',
        version: o.version,
        fulfillment: (() => {
          const f = fulfillments.find((x) => x.order_id === o.id);
          return toFulfillmentView(f, this.remoteContact(f, o.status, viewer));
        })(),
      };
      if (o.branch_id) dto.branchId = o.branch_id;
      if (o.order_group_id) dto.orderGroupId = o.order_group_id;
      if (o.completed_at) dto.completedAt = new Date(o.completed_at).toISOString();
      if (o.created_at) dto.createdAt = new Date(o.created_at).toISOString();
      const terms = o.terms_snapshot as Partial<OrderTermsSnapshot> | null | undefined;
      const method = terms?.payment?.method;
      if (typeof method === 'string' && PAYMENT_METHODS.has(method)) dto.paymentMethod = method as PaymentMethod;
      if (cap) dto.refundableMinor = cap.orderMinor;
      // B5: a box child's merchant sees the campaign and its own payout frozen at payment (not the buyer allocation).
      if (viewer.kind === 'MERCHANT' && o.channel === 'BOX' && terms?.campaign?.campaignId) {
        const payout = Number(terms.campaign.payoutTotalMinor);
        dto.box = { campaignId: terms.campaign.campaignId, payoutMinor: Number.isSafeInteger(payout) && payout >= 0 ? payout : 0 };
      }
      if (viewer.kind === 'CUSTOMER' && o.customer_user_id === viewer.userId) {
        const review = reviews.get(o.id);
        if (review && review.userId === viewer.userId) dto.reviewId = review.id;
        else if (!review && o.status === 'COMPLETED' && !affiliated.has(o.business_id)) dto.canReview = true;
      }
      return dto;
    });
  }

  /**
   * What staff can still refund per order and per line (B5), with the same accounting as the refund workflow
   * (`refund-allocation.ts`): every completed AND open refund holds capacity; the order is bounded by its received
   * allocation and by what remains of the captured payment attempt (a Liwa Box payment is shared by its children).
   * Nothing is refundable without a captured attempt, or while the order is disputed. Read-only cross-feature reads of
   * `refunds`/`refund_lines` and `payment_attempts` (never written here).
   */
  private async refundCapacities(rows: Row[], lines: Row[]): Promise<Map<string, { orderMinor: number; lines: Map<string, number> }>> {
    const ids = rows.map((r) => r.id as string);
    const used = CAPACITY_STATUSES as readonly string[];
    const lineUse = await this.db.query<{ order_line_id: string; quantity: number; amount: number }>(
      `SELECT rl.order_line_id, COALESCE(sum(rl.quantity), 0)::int AS quantity, COALESCE(sum(rl.amount_minor), 0)::bigint AS amount
         FROM refund_lines rl JOIN refunds r ON r.id = rl.refund_id
        WHERE r.order_id = ANY($1::uuid[]) AND r.status = ANY($2::text[]) AND rl.kind = 'MERCHANDISE' AND rl.order_line_id IS NOT NULL
        GROUP BY rl.order_line_id`,
      [ids, used],
    );
    const orderUse = await this.db.query<{ order_id: string; amount: number }>(
      `SELECT order_id, COALESCE(sum(amount_minor), 0)::bigint AS amount FROM refunds
        WHERE order_id = ANY($1::uuid[]) AND status = ANY($2::text[]) GROUP BY order_id`,
      [ids, used],
    );
    const allocations = await this.db.query<{ order_id: string; amount_minor: number }>(
      `SELECT order_id, amount_minor FROM order_payment_allocations WHERE order_id = ANY($1::uuid[])`,
      [ids],
    );
    const attempts = await this.db.query<{ checkout_id: string; id: string; amount_minor: number; status: string; used: number }>(
      `SELECT pa.checkout_id, pa.id, pa.amount_minor, pa.status,
              COALESCE((SELECT sum(r.amount_minor) FROM refunds r WHERE r.payment_attempt_id = pa.id AND r.status = ANY($2::text[])), 0)::bigint AS used
         FROM payment_attempts pa WHERE pa.checkout_id = ANY($1::uuid[]) AND pa.applied_to_checkout`,
      [[...new Set(rows.map((r) => r.checkout_id as string))], used],
    );
    const out = new Map<string, { orderMinor: number; lines: Map<string, number> }>();
    for (const o of rows) {
      const attempt = attempts.find((a) => a.checkout_id === o.checkout_id);
      const refundable = !!attempt && (REFUNDABLE_ATTEMPT_STATUSES as readonly string[]).includes(attempt.status) && o.financial_status !== 'DISPUTED';
      const allocation = allocations.find((a) => a.order_id === o.id);
      const orderMinor = refundable
        ? remainingRefundableMinor({
            orderReceivedMinor: allocation ? Math.min(Number(allocation.amount_minor), Number(o.total_minor)) : Number(o.total_minor),
            orderUsedMinor: Number(orderUse.find((u) => u.order_id === o.id)?.amount ?? 0),
            attemptCapturedMinor: Number(attempt!.amount_minor),
            attemptUsedMinor: Number(attempt!.used),
          })
        : 0;
      const perLine = new Map<string, number>();
      for (const l of lines.filter((x) => x.order_id === o.id)) {
        const u = lineUse.find((x) => x.order_line_id === l.id);
        perLine.set(
          l.id,
          refundable
            ? lineRefundableMinor({
                id: l.id,
                variantId: l.variant_id,
                quantity: l.quantity,
                paidMinor: Number(l.paid_minor),
                usedQuantity: Number(u?.quantity ?? 0),
                usedMinor: Number(u?.amount ?? 0),
              })
            : 0,
        );
      }
      out.set(o.id, { orderMinor, lines: perLine });
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------ fulfillment

  /**
   * advanceFulfillment (orders.fulfill, branch scope, If-Match). Only the transitions in ORDER_TRANSITIONS are
   * allowed. COMPLETED requires handover/pickup/delivery evidence and publishes `order.completed` exactly once
   * (COMPLETED is terminal). CANCELLED after capture publishes `order.cancelled` but does not refund money:
   * the refund workflow (BE-020) is separate and the financial status is untouched.
   *
   * Liwa Box child orders (BE-031) in a consolidated mode (HUB_PICKUP/HUB_DELIVERY): the merchant's READY means
   * "handed to the hub", never delivered — SHIPPED/COMPLETED are recorded by the assigned campaign operator on the
   * order group, which completes the child through {@link completeBoxChild}.
   */
  async advanceFulfillment(actor: Actor, businessId: string, orderId: string, expectedVersion: number, cmd: FulfillmentCommand): Promise<OrderDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'orders.fulfill');
    if (!isUuid(orderId)) throw Errors.notFound('Order not found');
    const row = await this.db.transaction(async () => {
      const o = await this.db.maybeOne(
        `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id
          WHERE o.id = $1 AND o.business_id = $2 FOR UPDATE OF o`,
        [orderId, access.businessId],
      );
      if (!o) throw Errors.notFound('Order not found');
      if (!this.access.coversBranch(access, o.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
      assertVersion(expectedVersion, o.version);
      const from = o.status as OrderStatus;
      const to = cmd.toStatus;
      if (!ORDER_TRANSITIONS[from].includes(to)) {
        throw Errors.conflict('INVALID_TRANSITION', `An order cannot move from ${from} to ${to}`, [{ from, to, allowed: ORDER_TRANSITIONS[from] }]);
      }
      const f = await this.db.maybeOne(`SELECT * FROM fulfillments WHERE order_id = $1 FOR UPDATE`, [o.id]);
      if (o.channel === 'BOX' && CONSOLIDATED_BOX_MODES.includes(f?.mode) && (to === 'SHIPPED' || to === 'COMPLETED')) {
        throw Errors.unprocessable(
          'FULFILLMENT_UNAVAILABLE',
          'Liwa Box items are handed to the campaign hub (READY); the campaign operator completes them when the box is delivered or collected',
        );
      }
      const evidence: Record<string, unknown> = {};
      if (to === 'SHIPPED') {
        if (o.channel === 'IN_STORE') throw Errors.unprocessable('FULFILLMENT_UNAVAILABLE', 'In-store orders are handed over, not shipped');
        if (!cmd.carrierReference?.trim()) throw Errors.unprocessable('EVIDENCE_REQUIRED', 'Shipping requires a carrier reference');
        evidence.carrierReference = cmd.carrierReference.trim();
      }
      if (to === 'COMPLETED') {
        if (f?.pickup_token_hash) {
          if (!cmd.pickupToken || !this.crypto.safeEqual(this.crypto.hashToken(cmd.pickupToken, 'pickup'), f.pickup_token_hash)) {
            throw Errors.unprocessable('EVIDENCE_REQUIRED', 'Completing this pickup requires the customer pickup proof');
          }
          evidence.pickupVerified = true;
        } else if (!cmd.evidence?.trim()) {
          throw Errors.unprocessable('EVIDENCE_REQUIRED', 'Completion requires handover, pickup or delivery evidence');
        }
      }
      if (to === 'CANCELLED' && !cmd.reason?.trim()) throw Errors.unprocessable('REASON_REQUIRED', 'Cancelling an order requires a reason');
      if (cmd.evidence?.trim()) evidence.note = cmd.evidence.trim();
      if (cmd.reason?.trim()) evidence.reason = cmd.reason.trim();
      return this.transitionLocked(o, f, to, userId, evidence, cmd);
    });
    return (await this.hydrate([row], { kind: 'MERCHANT' }, actor.user?.locale ?? 'en'))[0];
  }

  /**
   * Liwa Box (BE-031): the assigned campaign operator recorded the box delivered/collected. Completes one child order
   * through the same transition as a merchant completion — `order.completed` exactly once, hence exactly one
   * passport stamp per completed child (never per item or for the parent). Only a child whose items reached the hub
   * (READY) or were shipped (SHIPPED) completes; any other child stays unresolved (no fabricated completion).
   * Runs inside the caller's transaction, after the order group row lock. Returns null when nothing changed.
   */
  async completeBoxChild(orderId: string, actorUserId: string, evidence: Record<string, unknown>): Promise<Row | null> {
    if (!this.db.inTransaction()) throw new Error('completeBoxChild must run inside the order group transaction');
    const o = await this.lockOrder(orderId);
    if (!o || o.channel !== 'BOX' || (o.status !== 'READY' && o.status !== 'SHIPPED')) return null;
    const f = await this.db.maybeOne(`SELECT * FROM fulfillments WHERE order_id = $1 FOR UPDATE`, [o.id]);
    return this.transitionLocked(o, f, 'COMPLETED', actorUserId, { ...evidence, completedByBoxOperator: true }, {});
  }

  /** One validated status transition of a locked order: row, status evidence, fulfillment, events and audit. */
  private async transitionLocked(
    o: Row,
    f: Row | null,
    to: Exclude<OrderStatus, 'CONFIRMED'>,
    actorUserId: string,
    evidence: Record<string, unknown>,
    cmd: Pick<FulfillmentCommand, 'carrierReference' | 'reason'>,
  ): Promise<Row> {
    const from = o.status as OrderStatus;
    const updated = await this.db.one(
      `UPDATE orders SET status = $2, completed_at = CASE WHEN $2 = 'COMPLETED' THEN now() ELSE completed_at END,
                         version = version + 1, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [o.id, to],
    );
    updated.region_id = o.region_id;
    await this.db.exec(
      `INSERT INTO order_status_events(order_id, actor_user_id, from_status, to_status, source_key, evidence) VALUES ($1,$2,$3,$4,$5,$6)`,
      [o.id, actorUserId, from, to, `order:${o.id}:${to}:v${o.version}`, JSON.stringify(evidence)],
    );
    const fStatus = FULFILLMENT_STATUS_FOR[to];
    if (f && fStatus) {
      await this.db.exec(
        `UPDATE fulfillments SET status = $2, carrier_reference = COALESCE($3, carrier_reference),
                delivered_at = CASE WHEN $2 = 'DELIVERED' THEN now() ELSE delivered_at END,
                evidence = evidence || $4::jsonb, updated_at = now()
          WHERE id = $1`,
        [f.id, fStatus, cmd.carrierReference?.trim() || null, JSON.stringify(evidence)],
      );
    }
    const base = { orderId: o.id, businessId: o.business_id, regionId: o.region_id, customerUserId: o.customer_user_id };
    if (to === 'COMPLETED') {
      await this.outbox.publish({
        type: 'order.completed',
        aggregateType: 'order',
        aggregateId: o.id,
        aggregateVersion: updated.version,
        payload: {
          ...base,
          checkoutId: o.checkout_id,
          branchId: o.branch_id,
          channel: o.channel,
          assurance: o.assurance,
          eligibleMerchandiseMinor: o.merchandise_minor,
          totalMinor: o.total_minor,
          completedAt: new Date(updated.completed_at).toISOString(),
        },
      });
    }
    if (to === 'CANCELLED') {
      await this.outbox.publish({ type: 'order.cancelled', aggregateType: 'order', aggregateId: o.id, aggregateVersion: updated.version, payload: base });
      await this.audit.record({
        action: 'order.cancelled',
        resourceType: 'order',
        resourceId: o.id,
        businessId: o.business_id,
        regionId: o.region_id,
        reason: cmd.reason?.trim() ?? null,
        detail: { from, financialStatus: o.financial_status },
      });
    }
    return updated;
  }

  // ------------------------------------------------------------------------------------------ hooks for other features

  /** Locks an order row (refund capacity, claims). Must run inside a transaction. */
  async lockOrder(orderId: string): Promise<Row | null> {
    if (!isUuid(orderId)) return null;
    return this.db.maybeOne(
      `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId],
    );
  }

  /** Order row plus its lines and payment allocation (refund allocation input). */
  async getOrderRecord(orderId: string): Promise<{ order: Row; lines: Row[]; allocation: Row | null } | null> {
    if (!isUuid(orderId)) return null;
    const order = await this.db.maybeOne(`SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1`, [orderId]);
    if (!order) return null;
    const lines = await this.db.query(`SELECT * FROM order_lines WHERE order_id = $1 ORDER BY created_at, id`, [orderId]);
    const allocation = await this.db.maybeOne(`SELECT * FROM order_payment_allocations WHERE order_id = $1`, [orderId]);
    return { order, lines, allocation };
  }

  /** Financial status is separate from fulfillment status; refunds (BE-020) update it inside their transaction. */
  async setFinancialStatus(orderId: string, status: FinancialStatus): Promise<void> {
    await this.db.exec(`UPDATE orders SET financial_status = $2, version = version + 1, updated_at = now() WHERE id = $1`, [orderId, status]);
  }

  // ------------------------------------------------------------------------------------------ internals

  /**
   * Decrypted delivery address/contact of a remote (online) order for an already-authorized viewer: the buyer
   * (claimed owner or bound guest) always; the merchant handling the order only while it is still being fulfilled
   * (data minimization — 14-SECURITY, BR-040: a delivery phone is not marketing permission).
   */
  private remoteContact(f: Row | undefined, status: OrderStatus, viewer: Viewer): { deliveryAddress?: string; contactPhone?: string } | undefined {
    if (!f || (!f.address_encrypted && !f.contact_encrypted)) return undefined;
    if (viewer.kind === 'OPERATOR') return undefined;
    if (viewer.kind === 'MERCHANT' && (status === 'COMPLETED' || status === 'CANCELLED')) return undefined;
    const open = (blob: Buffer | null) => {
      if (!blob) return undefined;
      try {
        return this.crypto.decrypt(blob);
      } catch {
        return undefined;
      }
    };
    return { deliveryAddress: open(f.address_encrypted), contactPhone: open(f.contact_encrypted) };
  }

  private async loadVisible(actor: Actor, orderId: string): Promise<{ row: Row; viewer: Viewer }> {
    if (!isUuid(orderId)) throw Errors.notFound('Order not found');
    const own = await this.db.maybeOne(
      `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id
        WHERE o.id = $1 AND (o.customer_user_id = $2::uuid OR (o.customer_user_id IS NULL AND o.guest_session_id = $3::uuid))`,
      [orderId, actor.user?.id ?? null, actor.guestSession?.id ?? null],
    );
    if (own) return { row: own, viewer: own.customer_user_id ? { kind: 'CUSTOMER', userId: own.customer_user_id } : { kind: 'GUEST' } };
    if (actor.user) {
      const biz = await this.db.maybeOne<{ business_id: string; branch_id: string }>(`SELECT business_id, branch_id FROM orders WHERE id = $1`, [orderId]);
      if (biz) {
        const access = await this.access.businessPermission(actor, biz.business_id, 'orders.read');
        if (access && this.access.coversBranch(access, biz.branch_id)) {
          const row = await this.db.one(
            `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1 AND o.business_id = $2`,
            [orderId, access.businessId],
          );
          return { row, viewer: { kind: 'MERCHANT' } };
        }
      }
    }
    throw Errors.notFound('Order not found');
  }
}
