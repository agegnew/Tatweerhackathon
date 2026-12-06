import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts, RetentionPolicy } from '../../core/privacy/personal-data.registry';
import { CryptoService } from '../../core/security/crypto.service';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of purchases. Orders, lines, payments and refunds are transaction records kept under the resolved
 * retention policy (D-011) and stay linked to the anonymized account; only the delivery address/contact is
 * personal data that the order no longer needs once it has ended, so it is destroyed on deletion and by the
 * retention sweep. Open orders, refunds in flight and disputes block deletion.
 */
@Injectable()
export class OrdersPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'orders';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
    private readonly crypto: CryptoService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const orders = await this.db.query(
      `SELECT o.id, o.reference, o.business_id, b.name_en AS business_name, o.branch_id, o.channel, o.status, o.financial_status,
              o.currency, o.merchandise_minor, o.delivery_minor, o.fee_minor, o.tax_included_minor, o.total_minor, o.assurance,
              o.created_at, o.completed_at,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('name', l.snapshot->>'productNameEn', 'variant', l.snapshot->>'label',
                                                           'quantity', l.quantity, 'paidMinor', l.paid_minor) ORDER BY l.created_at, l.id)
                          FROM order_lines l WHERE l.order_id = o.id), '[]') AS lines,
              f.mode AS fulfillment_mode, f.status AS fulfillment_status, f.address_encrypted, f.contact_encrypted
         FROM orders o
         JOIN businesses b ON b.id = o.business_id
         LEFT JOIN LATERAL (SELECT * FROM fulfillments fl WHERE fl.order_id = o.id ORDER BY fl.created_at DESC LIMIT 1) f ON true
        WHERE o.customer_user_id = $1
        ORDER BY o.created_at DESC, o.id DESC LIMIT 5000`,
      [userId],
    );
    return orders.map((o) => ({
      id: o.id,
      reference: o.reference,
      businessId: o.business_id,
      businessName: o.business_name,
      branchId: o.branch_id,
      channel: o.channel,
      status: o.status,
      financialStatus: o.financial_status,
      currency: o.currency,
      merchandiseMinor: Number(o.merchandise_minor),
      deliveryMinor: Number(o.delivery_minor),
      feeMinor: Number(o.fee_minor),
      taxIncludedMinor: Number(o.tax_included_minor),
      totalMinor: Number(o.total_minor),
      assurance: o.assurance,
      createdAt: iso(o.created_at),
      completedAt: iso(o.completed_at),
      lines: o.lines,
      fulfillment: o.fulfillment_mode
        ? {
            mode: o.fulfillment_mode,
            status: o.fulfillment_status,
            deliveryAddress: this.open(o.address_encrypted),
            contactPhone: this.open(o.contact_encrypted),
          }
        : undefined,
    }));
  }

  async deletionBlockers(userId: string): Promise<string[]> {
    const r = await this.db.one(
      `SELECT bool_or(status NOT IN ('COMPLETED','CANCELLED')) AS open_orders,
              bool_or(financial_status IN ('REFUND_PENDING','DISPUTED')) AS open_money
         FROM orders WHERE customer_user_id = $1`,
      [userId],
    );
    const codes: string[] = [];
    if (r.open_orders) codes.push('OPEN_ORDERS');
    if (r.open_money) codes.push('REFUND_OR_DISPUTE_OPEN');
    return codes;
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const contact = await this.db.exec(
      `UPDATE fulfillments f SET address_encrypted = NULL, contact_encrypted = NULL, updated_at = now()
         FROM orders o WHERE o.id = f.order_id AND o.customer_user_id = $1
          AND (f.address_encrypted IS NOT NULL OR f.contact_encrypted IS NOT NULL)`,
      [userId],
    );
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE customer_user_id = $1`, [userId]);
    return { deliveryContactsDestroyed: contact.rowCount, transactionRecordsRetained: n };
  }

  /** Delivery address/contact of ended orders, after the configured window (placeholder until D-011). */
  async sweep(policy: RetentionPolicy): Promise<PrivacyCounts> {
    const r = await this.db.exec(
      `UPDATE fulfillments f SET address_encrypted = NULL, contact_encrypted = NULL, updated_at = now()
         FROM orders o
        WHERE o.id = f.order_id AND (f.address_encrypted IS NOT NULL OR f.contact_encrypted IS NOT NULL)
          AND o.status IN ('COMPLETED','CANCELLED') AND o.financial_status NOT IN ('REFUND_PENDING','DISPUTED')
          AND COALESCE(o.completed_at, o.updated_at) < now() - make_interval(days => $1)`,
      [policy.deliveryContactDays],
    );
    return { deliveryContactsExpired: r.rowCount };
  }

  private open(blob: Buffer | null): string | undefined {
    if (!blob) return undefined;
    try {
      return this.crypto.decrypt(blob);
    } catch {
      return undefined;
    }
  }
}
