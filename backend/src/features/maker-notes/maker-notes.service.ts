import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';
import { MakerNoteDto, MakerNoteInput } from './maker-notes.schemas';

interface NoteRow {
  speaker_en: string;
  speaker_ar: string | null;
  message_en: string;
  message_ar: string | null;
  voice_path: string | null;
  voice_seconds: number | null;
  voice_sample: boolean;
}

const COLUMNS = 'n.speaker_en, n.speaker_ar, n.message_en, n.message_ar, n.voice_path, n.voice_seconds, n.voice_sample';

const localized = (en: string, ar: string | null) => ({ en, ...(ar ? { ar } : {}) });

function toDto(r: NoteRow): MakerNoteDto {
  return {
    speaker: localized(r.speaker_en, r.speaker_ar),
    message: localized(r.message_en, r.message_ar),
    voice: r.voice_path && r.voice_seconds ? { url: r.voice_path, seconds: r.voice_seconds, sample: r.voice_sample } : null,
  };
}

/** Meet the maker: the family's short message to people who scan the sticker at home. Owns `maker_notes`. */
@Injectable()
export class MakerNotesService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  /** Public: the note of a VERIFIED shop; 404 when the shop has none, so the page simply leaves it out. */
  async getPublic(businessId: string): Promise<MakerNoteDto> {
    const row = isUuid(businessId)
      ? await this.db.maybeOne<NoteRow>(
          `SELECT ${COLUMNS} FROM maker_notes n JOIN businesses b ON b.id = n.business_id WHERE n.business_id = $1 AND b.status = 'VERIFIED'`,
          [businessId],
        )
      : null;
    if (!row) throw Errors.notFound('This shop has no message yet');
    return toDto(row);
  }

  /**
   * Public: who made this product, from the id on its sticker. Also answers for a product the shop no longer sells, so a
   * sticker at home keeps leading to the family. 404 for an unknown product or a shop that is not VERIFIED.
   */
  async makerOf(productId: string): Promise<{ businessId: string; note: MakerNoteDto | null }> {
    const row = isUuid(productId)
      ? await this.db.maybeOne<Partial<NoteRow> & { id: string }>(
          `SELECT b.id, ${COLUMNS} FROM products p JOIN businesses b ON b.id = p.business_id LEFT JOIN maker_notes n ON n.business_id = b.id
            WHERE p.id = $1 AND b.status = 'VERIFIED'`,
          [productId],
        )
      : null;
    if (!row) throw Errors.notFound('This product is not on Liwa');
    return { businessId: row.id, note: row.message_en ? toDto(row as NoteRow) : null };
  }

  /** The shop's own read: null when it has not written one. */
  async getManaged(actor: Actor, businessId: string): Promise<MakerNoteDto | null> {
    await this.access.requireBusiness(actor, businessId, 'business.read');
    const row = await this.db.maybeOne<NoteRow>(`SELECT ${COLUMNS} FROM maker_notes n WHERE n.business_id = $1`, [businessId]);
    return row ? toDto(row) : null;
  }

  async put(actor: Actor, businessId: string, input: MakerNoteInput): Promise<MakerNoteDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
      if (access.businessStatus === 'ARCHIVED') throw Errors.conflict('BUSINESS_NOT_EDITABLE', 'An archived business cannot change its message');
      const row = await this.db.one<NoteRow>(
        `INSERT INTO maker_notes AS n (business_id, speaker_en, speaker_ar, message_en, message_ar) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (business_id) DO UPDATE SET speaker_en = EXCLUDED.speaker_en, speaker_ar = EXCLUDED.speaker_ar,
                message_en = EXCLUDED.message_en, message_ar = EXCLUDED.message_ar, updated_at = now()
         RETURNING ${COLUMNS}`,
        [businessId, input.speaker.en, input.speaker.ar ?? null, input.message.en, input.message.ar ?? null],
      );
      await this.audit.record({
        action: 'business.maker_note.updated',
        resourceType: 'business',
        resourceId: businessId,
        businessId,
        regionId: access.regionId,
      });
      return toDto(row);
    });
  }
}
