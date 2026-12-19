import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

/**
 * BE-036 share of After Liwa bookings. The export lists the visitor's bookings with the names and cities of the
 * people they chose as gift recipients (never the encrypted phone numbers). On deletion the recipients, card message
 * and notes are erased; the booking row itself stays as the farm's record of a paid deposit.
 */
@Injectable()
export class SeasonsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'season-bookings';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT s.reference, s.status, s.quantity, s.total_minor, s.deposit_minor, s.recipients, s.gift_message, s.occasion,
              to_char(s.due_date, 'YYYY-MM-DD') AS due_date, s.created_at, o.kind, o.title_en, b.name_en
         FROM season_bookings s JOIN season_offers o ON o.id = s.offer_id JOIN businesses b ON b.id = s.business_id
        WHERE s.user_id = $1 ORDER BY s.created_at`,
      [userId],
    );
    return rows.map((r) => ({
      reference: r.reference,
      kind: r.kind,
      offer: r.title_en,
      businessName: r.name_en,
      status: r.status,
      quantity: r.quantity,
      totalMinor: r.total_minor,
      depositMinor: r.deposit_minor,
      recipients: ((r.recipients ?? []) as Array<{ name: string; city: string }>).map((x) => ({ name: x.name, city: x.city })),
      giftMessage: r.gift_message,
      occasion: r.occasion,
      dueDate: r.due_date,
      bookedAt: new Date(r.created_at).toISOString(),
    }));
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const r = await this.db.exec(
      `UPDATE season_bookings SET recipients = '[]', gift_message = NULL, buyer_note = NULL, updated_at = now()
        WHERE user_id = $1 AND (recipients <> '[]' OR gift_message IS NOT NULL OR buyer_note IS NOT NULL)`,
      [userId],
    );
    return { seasonBookingsErased: r.rowCount };
  }
}
