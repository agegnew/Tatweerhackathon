import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, actorScope } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { CheckoutsService } from '../airpay/checkouts.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { RemoteFulfillmentSnapshot } from '../orders/sale-snapshot';
import { FulfillmentOptions, OrderIntentDto, OrderIntentInput } from './online-orders.schemas';

/** Without a configuration row a sellable branch offers pickup only: delivery coverage is never invented (D-005). */
const DEFAULT_OPTIONS: FulfillmentOptions = { pickup: true, delivery: false, deliveryFeeMinor: 0 };

/**
 * After-visit single-merchant online ordering (BE-025, UF-010, RQ-024). Owns `branch_fulfillment_options`.
 *
 * `prepareOnlineOrder` turns a customer's (or bound guest's) single-business cart into an OrderIntent: a payer-bound
 * ONLINE checkout with a frozen quote — never an unpaid merchant order. The fulfillment choice is validated against the
 * branch's configured options (unsupported delivery is unavailable, not invented) and its fee is computed here, on
 * the server. Address/contact are encrypted before they enter any snapshot and are later visible only to the buyer and
 * the merchant handling the order. Pricing, offers, the zero-total rule, stock holds and offer capacity reuse the
 * normal checkout path (CheckoutsService.openOnline). Payment then uses only provider methods
 * (createPaymentAttempt with acceptedVersion); the CONFIRMED order with channel ONLINE exists only after verified
 * payment, and its purchase stamp waits for fulfillment completion (pickup/delivery evidence).
 */
@Injectable()
export class OnlineOrdersService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly limiter: RateLimiter,
    private readonly checkouts: CheckoutsService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async prepare(actor: Actor, input: OrderIntentInput): Promise<OrderIntentDto> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    this.limiter.consume('online-order-prepare', scope, 20, 60);
    return this.db.transaction(async () => {
      const options = await this.optionsFor(input.businessId, input.branchId);
      const mode = input.fulfillment.mode;
      const available = [...(options.pickup ? ['PICKUP'] : []), ...(options.delivery ? ['MERCHANT_DELIVERY'] : [])];
      if (!available.includes(mode)) {
        throw Errors.unprocessable('FULFILLMENT_UNAVAILABLE', 'This merchant does not offer this fulfillment option for the branch', [
          { field: 'fulfillment.mode', availableModes: available },
        ]);
      }
      const seal = (v: string | undefined) => (v ? this.crypto.encrypt(v).toString('base64') : null);
      const fulfillment: RemoteFulfillmentSnapshot = {
        mode,
        addressCiphertext: mode === 'MERCHANT_DELIVERY' ? seal(input.fulfillment.address) : null,
        contactCiphertext: seal(input.fulfillment.contactPhone),
      };
      const opened = await this.checkouts.openOnline(actor, {
        businessId: input.businessId,
        branchId: input.branchId,
        lines: input.lines,
        offerId: input.offerId,
        rewardGrantId: input.rewardGrantId,
        deliveryMinor: mode === 'MERCHANT_DELIVERY' ? options.deliveryFeeMinor : 0,
        fulfillment,
        acceptedQuoteId: input.acceptedQuoteId,
      });
      return { checkout: opened.checkout, quoteId: opened.quoteId, paymentRequired: true };
    });
  }

  /** Public read for the checkout: an ACTIVE branch of a VERIFIED business, 404 otherwise. */
  async publicOptions(businessId: string, branchId: string): Promise<FulfillmentOptions> {
    const visible =
      isUuid(businessId) && isUuid(branchId)
        ? await this.db.maybeOne(
            `SELECT 1 FROM branches br JOIN businesses b ON b.id = br.business_id
              WHERE br.id = $1 AND br.business_id = $2 AND br.status = 'ACTIVE' AND b.status = 'VERIFIED'`,
            [branchId, businessId],
          )
        : null;
    if (!visible) throw Errors.notFound('Branch not found');
    return this.optionsFor(businessId, branchId);
  }

  /** The shop's own read, also for a hidden branch or a suspended business: branches.read for that branch. */
  async managedOptions(actor: Actor, businessId: string, branchId: string): Promise<FulfillmentOptions> {
    await this.access.requireBusiness(actor, businessId, 'branches.read', { branchId });
    return this.optionsFor(businessId, branchId);
  }

  /** branches.write for that branch. Open checkouts keep the fee they froze; the next order uses these options. */
  async setOptions(actor: Actor, businessId: string, branchId: string, input: FulfillmentOptions): Promise<FulfillmentOptions> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'branches.write', { branchId });
      if (access.businessStatus === 'ARCHIVED') throw Errors.conflict('BUSINESS_NOT_EDITABLE', 'An archived business cannot change its locations');
      await this.db.exec(
        `INSERT INTO branch_fulfillment_options(branch_id, business_id, pickup_enabled, delivery_enabled, delivery_fee_minor)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (branch_id) DO UPDATE SET pickup_enabled = EXCLUDED.pickup_enabled, delivery_enabled = EXCLUDED.delivery_enabled,
                delivery_fee_minor = EXCLUDED.delivery_fee_minor, version = branch_fulfillment_options.version + 1, updated_at = now()`,
        [branchId, businessId, input.pickup, input.delivery, input.deliveryFeeMinor],
      );
      await this.audit.record({
        action: 'branch.fulfillment.updated',
        resourceType: 'branch',
        resourceId: branchId,
        businessId,
        regionId: access.regionId,
        detail: { ...input },
      });
      return this.optionsFor(businessId, branchId);
    });
  }

  /** Remote fulfillment options of a branch of the business (404 when the branch is not the business's). */
  async optionsFor(businessId: string, branchId: string): Promise<FulfillmentOptions> {
    const row = isUuid(businessId) && isUuid(branchId)
      ? await this.db.maybeOne(
          `SELECT b.id, o.pickup_enabled, o.delivery_enabled, o.delivery_fee_minor
             FROM branches b LEFT JOIN branch_fulfillment_options o ON o.branch_id = b.id AND o.business_id = b.business_id
            WHERE b.id = $1 AND b.business_id = $2`,
          [branchId, businessId],
        )
      : null;
    if (!row) throw Errors.notFound('Branch not found');
    if (row.pickup_enabled === null || row.pickup_enabled === undefined) return DEFAULT_OPTIONS;
    return { pickup: row.pickup_enabled, delivery: row.delivery_enabled, deliveryFeeMinor: Number(row.delivery_fee_minor) };
  }
}
