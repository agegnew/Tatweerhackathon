import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts, RetentionPolicy } from '../../core/privacy/personal-data.registry';
import { CryptoService } from '../../core/security/crypto.service';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of Liwa Box orders (BE-031). Order groups are transaction records kept under the resolved retention
 * policy (D-011); the box delivery address/contact (parent fulfillment, and the sealed copy of a still-held
 * reservation) is the personal data: exported to its owner, destroyed on erasure and by the retention sweep after
 * `RETENTION_DELIVERY_CONTACT_DAYS` once the box fulfillment ended. Merchant child orders are covered by the orders
 * contributor. An open box (paid, not yet delivered/failed) blocks deletion.
 */
@Injectable()
export class LiwaBoxPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'orderGroups';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
    private readonly crypto: CryptoService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT g.id, g.reference, g.campaign_id, c.name_en AS campaign_name, g.currency, g.merchandise_minor, g.delivery_minor, g.fee_minor,
              g.total_minor, g.created_at,
              COALESCE((SELECT jsonb_agg(o.id ORDER BY o.id) FROM orders o WHERE o.order_group_id = g.id), '[]') AS order_ids,
              f.mode AS fulfillment_mode, f.status AS fulfillment_status, f.delivered_at, f.address_encrypted, f.contact_encrypted
         FROM order_groups g
         JOIN campaigns c ON c.id = g.campaign_id
         LEFT JOIN fulfillments f ON f.order_group_id = g.id
        WHERE g.customer_user_id = $1
        ORDER BY g.created_at DESC, g.id DESC LIMIT 5000`,
      [userId],
    );
    return rows.map((g) => ({
      id: g.id,
      reference: g.reference,
      campaignId: g.campaign_id,
      campaignName: g.campaign_name,
      currency: g.currency,
      merchandiseMinor: Number(g.merchandise_minor),
      deliveryMinor: Number(g.delivery_minor),
      feeMinor: Number(g.fee_minor),
      totalMinor: Number(g.total_minor),
      createdAt: iso(g.created_at),
      orderIds: g.order_ids,
      fulfillment: g.fulfillment_mode
        ? {
            mode: g.fulfillment_mode,
            status: g.fulfillment_status,
            deliveredAt: iso(g.delivered_at),
            deliveryAddress: this.open(g.address_encrypted),
            contactPhone: this.open(g.contact_encrypted),
            isSimulated: true,
          }
        : undefined,
    }));
  }

  async deletionBlockers(userId: string): Promise<string[]> {
    const r = await this.db.one(
      `SELECT EXISTS (SELECT 1 FROM order_groups g JOIN fulfillments f ON f.order_group_id = g.id
                       WHERE g.customer_user_id = $1 AND f.status NOT IN ('DELIVERED','FAILED','RETURNED')) AS open_boxes`,
      [userId],
    );
    return r.open_boxes ? ['OPEN_BOX_ORDERS'] : [];
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const groups = await this.db.exec(
      `UPDATE fulfillments f SET address_encrypted = NULL, contact_encrypted = NULL, updated_at = now()
         FROM order_groups g WHERE g.id = f.order_group_id AND g.customer_user_id = $1
          AND (f.address_encrypted IS NOT NULL OR f.contact_encrypted IS NOT NULL)`,
      [userId],
    );
    const held = await this.db.exec(
      `UPDATE box_reservations r SET address_encrypted = NULL, contact_encrypted = NULL, updated_at = now()
         FROM checkouts c WHERE c.id = r.checkout_id AND c.payer_user_id = $1
          AND (r.address_encrypted IS NOT NULL OR r.contact_encrypted IS NOT NULL)`,
      [userId],
    );
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM order_groups WHERE customer_user_id = $1`, [userId]);
    return { deliveryContactsDestroyed: groups.rowCount + held.rowCount, transactionRecordsRetained: n };
  }

  /** Box destinations of ended box fulfillments, after the configured window (placeholder until D-011). */
  async sweep(policy: RetentionPolicy): Promise<PrivacyCounts> {
    const r = await this.db.exec(
      `UPDATE fulfillments f SET address_encrypted = NULL, contact_encrypted = NULL, updated_at = now()
        WHERE f.order_group_id IS NOT NULL AND (f.address_encrypted IS NOT NULL OR f.contact_encrypted IS NOT NULL)
          AND f.status IN ('DELIVERED','FAILED','RETURNED')
          AND COALESCE(f.delivered_at, f.updated_at) < now() - make_interval(days => $1)`,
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
