import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { DEFAULT_PAGE_SIZE, list, ok } from '../../core/http/pagination';
import { zQueryInt, zUuid, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { PassportService } from './passport.service';

const PageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(DEFAULT_PAGE_SIZE),
});
const PassportQuery = PageQuery.extend({ programId: zUuid });
const InitializeBody = z.strictObject({ programId: zUuid });

@Controller()
export class PassportController {
  constructor(private readonly passports: PassportService) {}

  /** listPassportPrograms — public active programs of a region. */
  @Get('regions/:regionId/passport-programs')
  @Header('Cache-Control', 'public, max-age=60')
  async listPassportPrograms(
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Query(new ZodPipe(PageQuery)) q: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.passports.listActivePrograms(regionId, q);
    return list(items, nextCursor);
  }

  /** initializePassport — create or return the caller's own collection; never enrolls in marketing. */
  @Post('me/passports')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('initializePassport')
  async initializePassport(@CurrentActor() actor: Actor, @Body(new ZodPipe(InitializeBody)) body: z.infer<typeof InitializeBody>) {
    return ok(await this.passports.initializePassport(actor.user!.id, body.programId));
  }

  /** getPassport — the caller's persistent collection (private; default Cache-Control: no-store). */
  @Get('me/passport')
  @RequireUser()
  async getPassport(@CurrentActor() actor: Actor, @Query(new ZodPipe(PassportQuery)) q: z.infer<typeof PassportQuery>) {
    return ok(await this.passports.getPassportView(actor.user!.id, q.programId, q));
  }
}
