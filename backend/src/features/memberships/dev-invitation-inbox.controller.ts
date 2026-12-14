import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../../core/config/app-config';
import { DomainError, Errors } from '../../core/http/errors';
import { ZodPipe } from '../../core/http/zod.pipe';
import { normalizeIdentifier } from '../auth/identifier';
import { DevInboxInvitationDelivery, InvitationDelivery } from './invitation-delivery';
import { InvitationsService } from './invitations.service';

const Query$ = z.strictObject({ destination: z.string().trim().min(3).max(320) });

/**
 * Local/demo-only window into the development invitation inbox, the twin of DevOtpInboxController: a person running
 * the demo can open the invitation link a team member would have received, without SMS or email. Not part of the
 * public product. Returns 404 unless the dev-inbox delivery adapter is active (OTP_PROVIDER=dev-inbox),
 * DEMO_FEATURES_ENABLED=true and APP_ENV is not staging/production. The destination is normalized like the
 * invitation itself (E.164 phone, UAE 05XXXXXXXX accepted, or lower-cased email). The inbox lives in API memory, so
 * an API restart empties it.
 */
@Controller('dev/invitation-inbox')
export class DevInvitationInboxController {
  constructor(
    private readonly delivery: InvitationDelivery,
    private readonly invitations: InvitationsService,
    private readonly config: AppConfig,
  ) {}

  @Get('latest')
  async latest(@Query(new ZodPipe(Query$)) q: z.infer<typeof Query$>) {
    if (!(this.delivery instanceof DevInboxInvitationDelivery) || !this.config.demoEnabled || this.config.isProductionLike) {
      throw Errors.notFound();
    }
    let destination: string;
    try {
      destination = normalizeIdentifier(q.destination.includes('@') ? 'EMAIL' : 'PHONE', q.destination);
    } catch (err) {
      if (err instanceof DomainError) throw Errors.notFound();
      throw err;
    }
    const m = this.delivery.latest(destination);
    if (!m || m.expiresAt.getTime() < Date.now()) throw Errors.notFound();
    return {
      data: {
        destination: m.destination,
        invitationId: m.invitationId,
        businessId: m.businessId,
        businessName: m.businessName,
        status: (await this.invitations.statusOf(m.invitationId)) ?? 'REVOKED',
        acceptPath: m.acceptPath,
        token: m.token,
        expiresAt: m.expiresAt.toISOString(),
      },
    };
  }
}
