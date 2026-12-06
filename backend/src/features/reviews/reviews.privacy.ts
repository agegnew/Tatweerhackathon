import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of reviews. Deleting an account is the author's own removal path (merchants still cannot delete
 * criticism): reviews become REMOVED_BY_AUTHOR (leaving public listings and rating averages) and their text and
 * revision history are erased. Moderation report snapshots stay as moderation evidence (D-011).
 */
@Injectable()
export class ReviewsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'reviews';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT r.id, r.order_id, r.business_id, b.name_en AS business_name, r.rating, r.body, r.status, r.edited_at, r.created_at,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('rating', v.rating, 'body', v.body, 'at', v.created_at) ORDER BY v.created_at, v.id)
                          FROM review_revisions v WHERE v.review_id = r.id), '[]') AS revisions,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('body', p.body, 'at', p.created_at) ORDER BY p.created_at, p.id)
                          FROM review_replies p WHERE p.review_id = r.id), '[]') AS merchant_replies
         FROM reviews r JOIN businesses b ON b.id = r.business_id
        WHERE r.user_id = $1 ORDER BY r.created_at, r.id`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      businessId: r.business_id,
      businessName: r.business_name,
      rating: r.rating,
      body: r.body,
      status: r.status,
      editedAt: iso(r.edited_at),
      createdAt: iso(r.created_at),
      revisions: r.revisions,
      merchantReplies: r.merchant_replies,
    }));
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const revisions = await this.db.exec(
      `UPDATE review_revisions SET body = '', updated_at = now() WHERE body <> '' AND review_id IN (SELECT id FROM reviews WHERE user_id = $1)`,
      [userId],
    );
    const reviews = await this.db.exec(
      `UPDATE reviews SET status = 'REMOVED_BY_AUTHOR', body = '', updated_at = now() WHERE user_id = $1`,
      [userId],
    );
    return { reviewsRemoved: reviews.rowCount, revisionTextsErased: revisions.rowCount };
  }
}
