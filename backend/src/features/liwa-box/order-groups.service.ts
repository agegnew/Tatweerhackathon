import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { OrderViewer, OrdersService } from '../orders/orders.service';
import { FulfillmentStatus, toFulfillmentView } from '../orders/orders.types';
import { MoneySummary } from '../orders/sale-snapshot';
import { GroupFulfillmentSnapshot } from './box-reservations.service';
import { BoxFulfillmentInput, OrderGroupDto, OrderGroupListQuery } from './liwa-box.schemas';

type GroupViewer = { kind: 'BUYER'; orders: OrderViewer } | { kind: 'OPERATOR' };
type ToStatus = BoxFulfillmentInput['toStatus'];

/**
 * Parent (box) fulfillment transitions recorded by the assigned operator. COMPLETED = the box was delivered or
 * collected (DELIVERED); a DELIVERED box can be COMPLETED again to complete a late child that reached the hub
 * afterwards. CANCELLED = the box fulfillment failed (FAILED): children stay as they are and are resolved through
 * merchant cancellation/refunds (no silent substitution, no global completion).
 */
const GROUP_TRANSITIONS: Record<FulfillmentStatus, ToStatus[]> = {
  PENDING: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SHIPPED', 'COMPLETED', 'CANCELLED'],
  SHIPPED: ['COMPLETED', 'CANCELLED'],
  DELIVERED: ['COMPLETED'],
  FAILED: [],
  RETURNED: [],
};
const GROUP_STATUS_FOR: Record<ToStatus, FulfillmentStatus> = {
  PREPARING: 'PREPARING',
  READY: 'READY',
  SHIPPED: 'SHIPPED',
  COMPLETED: 'DELIVERED',
  CANCELLED: 'FAILED',
};
const SIMULATED_NOTE = 'Simulated consolidation and delivery: no real courier, warehouse or cold chain is involved.';

/**
 * Liwa Box order groups: the buyer's parent view and the assigned operator's fulfillment (BE-031, 08 §7–§8).
 *
 * Visibility: the buyer (signed-in owner, or the bound guest session while unclaimed) sees the whole group — every
 * merchant child with its status and the buyer's own destination. An operator sees a group only with
 * `region.fulfillment.read|operate` in the campaign's region AND an active `campaign_operator_grants` row for the
 * group's campaign version (assignment); the operator view carries the destination only when the operator delivers
 * it (HUB_DELIVERY) and never child-order contact data. Everybody else gets 404. Merchants never use this API: they
 * see only their own child order through the merchant order endpoints.
 */
@Injectable()
export class OrderGroupsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly orders: OrdersService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  /** getOrderGroup — group buyer or assigned fulfillment operator; others 404. */
  async getForActor(actor: Actor, orderGroupId: string): Promise<OrderGroupDto> {
    if (!isUuid(orderGroupId)) throw Errors.notFound('Order group not found');
    const g = await this.db.maybeOne(`SELECT * FROM order_groups WHERE id = $1`, [orderGroupId]);
    if (!g) throw Errors.notFound('Order group not found');
    const locale = actor.user?.locale ?? 'en';
    if (actor.user && g.customer_user_id === actor.user.id) return this.toDto(g, { kind: 'BUYER', orders: { kind: 'CUSTOMER', userId: actor.user.id } }, locale);
    if (!g.customer_user_id && actor.guestSession && g.guest_session_id === actor.guestSession.id) {
      return this.toDto(g, { kind: 'BUYER', orders: { kind: 'GUEST' } }, locale);
    }
    if (actor.user && (await this.isAssignedOperator(actor.user.id, g, 'read'))) return this.toDto(g, { kind: 'OPERATOR' }, locale);
    throw Errors.notFound('Order group not found');
  }

  /** listAssignedBoxFulfillments — region.fulfillment.read + an active assignment to the group's campaign version. */
  async listAssigned(actor: Actor, regionId: string, query: OrderGroupListQuery): Promise<{ items: OrderGroupDto[]; nextCursor: string | null }> {
    const access = await this.access.requireRegion(actor, regionId, 'region.fulfillment.read');
    const c = readCursor(query.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT g.*, ${cursorAtSql('g.created_at')} AS cursor_at
         FROM order_groups g
        WHERE g.region_id = $1
          AND EXISTS (SELECT 1 FROM campaign_operator_grants og
                       WHERE og.campaign_version_id = g.campaign_version_id AND og.user_id = $2 AND og.revoked_at IS NULL
                         AND og.permissions && ARRAY['fulfillment.read','fulfillment.operate']::text[])
          AND ($3::timestamptz IS NULL OR (g.created_at, g.id) < ($3::timestamptz, $4::uuid))
        ORDER BY g.created_at DESC, g.id DESC LIMIT $5`,
      [access.regionId, access.userId, c?.at ?? null, c?.id ?? null, query.limit + 1],
    );
    const page = pageOf(rows, query.limit);
    const locale = actor.user?.locale ?? 'en';
    const items: OrderGroupDto[] = [];
    for (const g of page.rows) items.push(await this.toDto(g, { kind: 'OPERATOR' }, locale));
    return { items, nextCursor: page.nextCursor };
  }

  /**
   * advanceBoxFulfillment — region.fulfillment.operate + assignment (fulfillment.operate). Runs inside the
   * @Idempotent interceptor transaction. Records actual consolidation/shipping/delivery evidence on the parent:
   * merchant READY means "handed to the hub"; parent COMPLETED (delivered/collected, evidence required) completes
   * exactly the children whose items reached the hub (READY) or shipped, each through the normal order completion
   * (`order.completed` → one passport stamp per child). Children that never arrived stay unresolved exceptions.
   */
  async advance(actor: Actor, regionId: string, orderGroupId: string, cmd: BoxFulfillmentInput): Promise<OrderGroupDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireRegion(actor, regionId, 'region.fulfillment.operate');
    if (!isUuid(orderGroupId)) throw Errors.notFound('Order group not found');
    return this.db.transaction(async () => {
      const g = await this.db.maybeOne(`SELECT * FROM order_groups WHERE id = $1 AND region_id = $2 FOR UPDATE`, [orderGroupId, access.regionId]);
      if (!g || !(await this.isAssignedOperator(userId, g, 'operate'))) throw Errors.notFound('Order group not found');
      const f = await this.db.one(`SELECT * FROM fulfillments WHERE order_group_id = $1 FOR UPDATE`, [g.id]);
      const from = f.status as FulfillmentStatus;
      const to = cmd.toStatus;
      if (!GROUP_TRANSITIONS[from].includes(to)) {
        throw Errors.conflict('INVALID_TRANSITION', `A box fulfillment cannot move from ${from} to ${to}`, [{ from, to, allowed: GROUP_TRANSITIONS[from] }]);
      }
      const evidence: Record<string, unknown> = { actorUserId: userId, isSimulated: true };
      if (to === 'SHIPPED') {
        if (f.mode === 'HUB_PICKUP') throw Errors.unprocessable('FULFILLMENT_UNAVAILABLE', 'A hub-pickup box is collected at the hub, not shipped');
        if (!cmd.carrierReference?.trim()) throw Errors.unprocessable('EVIDENCE_REQUIRED', 'Shipping requires a carrier reference');
        evidence.carrierReference = cmd.carrierReference.trim();
      }
      if (to === 'COMPLETED' && !cmd.evidence?.trim()) {
        throw Errors.unprocessable('EVIDENCE_REQUIRED', 'Completion requires delivery or collection evidence');
      }
      if (to === 'CANCELLED' && !cmd.reason?.trim()) throw Errors.unprocessable('REASON_REQUIRED', 'Recording a failed box fulfillment requires a reason');
      if (cmd.evidence?.trim()) evidence.note = cmd.evidence.trim();
      if (cmd.reason?.trim()) evidence.reason = cmd.reason.trim();

      const children = await this.db.query<{ id: string; status: string }>(`SELECT id, status FROM orders WHERE order_group_id = $1 ORDER BY id`, [g.id]);
      const completed: string[] = [];
      if (to === 'COMPLETED') {
        for (const child of children) {
          if (await this.orders.completeBoxChild(child.id, userId, { orderGroupId: g.id, note: evidence.note })) completed.push(child.id);
        }
        if (!completed.length) {
          throw Errors.conflict('NOTHING_TO_COMPLETE', 'No merchant child order has reached the hub (READY) or shipped yet', [
            { children: children.map((c) => ({ orderId: c.id, status: c.status })) },
          ]);
        }
      }
      const status = GROUP_STATUS_FOR[to];
      const stamp = { ...evidence, ...(completed.length ? { completedOrderIds: completed } : {}) };
      await this.db.exec(
        `UPDATE fulfillments SET status = $2, carrier_reference = COALESCE($3, carrier_reference),
                delivered_at = CASE WHEN $2 = 'DELIVERED' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
                evidence = evidence || jsonb_build_object($4::text, $5::jsonb), updated_at = now()
          WHERE id = $1`,
        [f.id, status, cmd.carrierReference?.trim() || null, `${to}:${new Date().toISOString()}`, JSON.stringify(stamp)],
      );
      await this.db.exec(`UPDATE order_groups SET updated_at = now() WHERE id = $1`, [g.id]);
      const after = await this.db.query<{ id: string; status: string }>(`SELECT id, status FROM orders WHERE order_group_id = $1 ORDER BY id`, [g.id]);
      const unresolved = after.filter((o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED').map((o) => o.id);
      await this.audit.record({
        action: 'box.fulfillment_advanced',
        resourceType: 'order_group',
        resourceId: g.id,
        actorUserId: userId,
        regionId: g.region_id,
        reason: cmd.reason?.trim() ?? null,
        detail: { from, to: status, mode: f.mode, completedOrderIds: completed, unresolvedOrderIds: unresolved, isSimulated: true },
      });
      await this.outbox.publish({
        type: 'box.order_group.fulfillment_changed',
        aggregateType: 'order_group',
        aggregateId: g.id,
        payload: {
          orderGroupId: g.id,
          campaignId: g.campaign_id,
          campaignVersionId: g.campaign_version_id,
          regionId: g.region_id,
          from,
          status,
          completedOrderIds: completed,
          unresolvedOrderIds: unresolved,
          isSimulated: true,
        },
      });
      return this.toDto(g, { kind: 'OPERATOR' }, actor.user?.locale ?? 'en');
    });
  }

  // ------------------------------------------------------------------------------------------ internals

  /** Active region permission AND an active assignment to the group's campaign version. */
  private async isAssignedOperator(userId: string, g: Row, need: 'read' | 'operate'): Promise<boolean> {
    const region = await this.access.loadRegionAccess(userId, g.region_id);
    const regionPermission = need === 'read' ? 'region.fulfillment.read' : 'region.fulfillment.operate';
    if (!region || !region.permissions.has(regionPermission)) return false;
    const grants = need === 'read' ? ['fulfillment.read', 'fulfillment.operate'] : ['fulfillment.operate'];
    const grant = await this.db.maybeOne(
      `SELECT 1 FROM campaign_operator_grants
        WHERE campaign_version_id = $1 AND user_id = $2 AND revoked_at IS NULL AND permissions && $3::text[]`,
      [g.campaign_version_id, userId, grants],
    );
    return !!grant;
  }

  private async toDto(g: Row, viewer: GroupViewer, locale: 'en' | 'ar'): Promise<OrderGroupDto> {
    const rows = await this.db.query(
      `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.order_group_id = $1 ORDER BY o.created_at, o.id`,
      [g.id],
    );
    const orders = await this.orders.hydrate(rows, viewer.kind === 'BUYER' ? viewer.orders : { kind: 'OPERATOR' }, locale);
    const f = (await this.db.maybeOne(`SELECT * FROM fulfillments WHERE order_group_id = $1`, [g.id])) ?? undefined;
    const plan = (g.fulfillment_snapshot ?? {}) as Partial<GroupFulfillmentSnapshot>;
    const instructions = [plan.customerInstructions, plan.operatorName ? `Operated by ${plan.operatorName}.` : null, SIMULATED_NOTE]
      .filter((s): s is string => !!s && !!s.trim())
      .join(' ');
    const fulfillment = toFulfillmentView(f, this.groupContact(f, viewer), instructions);
    if (plan.operatorName) fulfillment.assignedOperatorDisplayName = plan.operatorName.slice(0, 200);
    const sum = (k: keyof MoneySummary) => orders.reduce((s, o) => s + (o.money[k] as number), 0);
    const money: MoneySummary = {
      currency: 'AED',
      subtotalMinor: sum('subtotalMinor'),
      discountMinor: sum('discountMinor'),
      deliveryMinor: Number(g.delivery_minor),
      feeMinor: Number(g.fee_minor),
      taxIncludedMinor: sum('taxIncludedMinor'),
      totalMinor: Number(g.total_minor),
    };
    return { id: g.id, reference: g.reference, campaignId: g.campaign_id, orders, money, fulfillment, isSimulated: true };
  }

  /**
   * Destination of the box for an authorized viewer: the buyer always (while it is retained); the assigned operator
   * only what its obligation needs while the box is open — address and phone for consolidated delivery, the phone
   * for hub pickup (collection contact), nothing for split shipping (merchants ship directly).
   */
  private groupContact(f: Row | undefined, viewer: GroupViewer): { deliveryAddress?: string; contactPhone?: string } | undefined {
    if (!f || (!f.address_encrypted && !f.contact_encrypted)) return undefined;
    const open = (blob: Buffer | null) => {
      if (!blob) return undefined;
      try {
        return this.crypto.decrypt(blob);
      } catch {
        return undefined;
      }
    };
    if (viewer.kind === 'BUYER') return { deliveryAddress: open(f.address_encrypted), contactPhone: open(f.contact_encrypted) };
    if (f.status === 'DELIVERED' || f.status === 'FAILED' || f.status === 'RETURNED') return undefined;
    if (f.mode === 'HUB_DELIVERY') return { deliveryAddress: open(f.address_encrypted), contactPhone: open(f.contact_encrypted) };
    if (f.mode === 'HUB_PICKUP') return { contactPhone: open(f.contact_encrypted) };
    return undefined;
  }
}
