import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { zUuid, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { VisitsService } from './visits.service';

const ProofToken = z.string().min(32).max(256);
const VisitProofInput = z.strictObject({ purpose: z.enum(['VISIT', 'EXPERIENCE']) });
const CheckinInput = z.strictObject({ challengeToken: ProofToken });
/**
 * `confirmed` is a real boolean: the operation is "confirm or reject observed presence" and Checkin has a
 * REJECTED state, so `false` records a rejection.
 */
const ConfirmInput = z.strictObject({ confirmed: z.boolean(), reason: z.string().max(1000).optional() });
const StaffVisitInput = z.strictObject({ branchId: zUuid, visitorProof: ProofToken });
const ExperienceInput = z.strictObject({
  branchId: zUuid,
  visitorProof: ProofToken,
  experienceKey: z.string().trim().min(1).max(100),
  occurrenceKey: z.string().trim().min(1).max(100),
});

/** BE-021 endpoints. Thin: validation here, protocol/scope rules in VisitsService. */
@Controller()
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  /** createVisitorProof — self; single-use pairing proof (replay body stored encrypted). */
  @Post('me/visit-proofs')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createVisitorProof', { sensitive: true })
  async createVisitorProof(@CurrentActor() actor: Actor, @Body(new ZodPipe(VisitProofInput)) body: z.infer<typeof VisitProofInput>) {
    return ok(await this.visits.createVisitorProof(actor, body.purpose));
  }

  /** createVisitChallenge — `visits.verify` at the branch; rotating on-site code. */
  @Post('businesses/:businessId/branches/:branchId/visit-challenges')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createVisitChallenge', { sensitive: true })
  async createVisitChallenge(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('branchId', new ZodPipe(zUuid)) branchId: string,
  ) {
    return ok(await this.visits.createVisitChallenge(actor, businessId, branchId));
  }

  /** getMyVisitCheckin — self; the caller's own check-in status (others' or unknown ids are 404). No-store. */
  @Get('me/visit-checkins/:checkinId')
  @RequireUser()
  async getMyVisitCheckin(@CurrentActor() actor: Actor, @Param('checkinId', new ZodPipe(zUuid)) checkinId: string) {
    return ok(await this.visits.getMyCheckin(actor, checkinId));
  }

  /** requestVisitCheckin — authenticated customer after scanning; pending until staff confirm. */
  @Post('visits/checkins')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('requestVisitCheckin')
  async requestVisitCheckin(@CurrentActor() actor: Actor, @Body(new ZodPipe(CheckinInput)) body: z.infer<typeof CheckinInput>) {
    return ok(await this.visits.requestCheckin(actor, body.challengeToken));
  }

  /** confirmVisitCheckin — `visits.verify` on the check-in's branch. */
  @Post('businesses/:businessId/visits/:checkinId/confirm')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('confirmVisitCheckin')
  async confirmVisitCheckin(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('checkinId', new ZodPipe(zUuid)) checkinId: string,
    @Body(new ZodPipe(ConfirmInput)) body: z.infer<typeof ConfirmInput>,
  ) {
    return ok(await this.visits.confirmCheckin(actor, businessId, checkinId, body));
  }

  /** recordStaffVisit — `visits.verify`; customer pairing proof fallback. */
  @Post('businesses/:businessId/visits')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('recordStaffVisit')
  async recordStaffVisit(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Body(new ZodPipe(StaffVisitInput)) body: z.infer<typeof StaffVisitInput>,
  ) {
    return ok(await this.visits.recordStaffVisit(actor, businessId, body));
  }

  /** recordExperience — `experiences.verify`; named experience occurrence with customer proof. */
  @Post('businesses/:businessId/experience-attendances')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('recordExperience')
  async recordExperience(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Body(new ZodPipe(ExperienceInput)) body: z.infer<typeof ExperienceInput>,
  ) {
    return ok(await this.visits.recordExperience(actor, businessId, body));
  }
}
