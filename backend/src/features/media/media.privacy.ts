import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';
import { MediaStorage } from '../../core/storage/media-storage';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of media. Personal uploads (no business) are the user's own: on erase they leave every public
 * surface (status REJECTED, derivative unlinked) and their bytes are deleted after the transaction commits.
 * Media uploaded on behalf of a business belongs to that business and is not touched.
 */
@Injectable()
export class MediaPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'media';
  private readonly logger = new Logger('MediaPrivacy');

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
    private readonly storage: MediaStorage,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT id, kind, mime_type, size_bytes, status, created_at FROM media_assets WHERE uploaded_by = $1 AND business_id IS NULL
        ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((m) => ({ id: m.id, kind: m.kind, mimeType: m.mime_type, sizeBytes: Number(m.size_bytes), status: m.status, uploadedAt: iso(m.created_at) }));
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const rows = await this.db.query<{ id: string; object_key: string; approved_object_key: string | null }>(
      `SELECT id, object_key, approved_object_key FROM media_assets WHERE uploaded_by = $1 AND business_id IS NULL FOR UPDATE`,
      [userId],
    );
    if (!rows.length) return {};
    await this.db.exec(
      `UPDATE media_assets SET status = 'REJECTED', approved_object_key = NULL, updated_at = now() WHERE id = ANY($1::uuid[])`,
      [rows.map((r) => r.id)],
    );
    const keys = rows.flatMap((r) => [r.object_key, r.approved_object_key].filter((k): k is string => !!k));
    this.db.afterCommit(async () => {
      for (const key of keys) {
        await this.storage.delete(key).catch(() => this.logger.warn('personal media object delete failed; retry from the media cleanup runbook'));
      }
    });
    return { personalMediaErased: rows.length };
  }
}
