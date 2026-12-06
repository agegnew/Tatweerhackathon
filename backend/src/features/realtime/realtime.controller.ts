import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor } from '../../core/security/decorators';
import { RealtimeService } from './realtime.service';

const TicketInput = z.strictObject({
  resourceType: z.enum(['CHECKOUT', 'ORDER', 'PASSPORT']),
  resourceId: z.uuid(),
});

/** createRealtimeTicket — session or guest, CSRF; one short-lived single-use ticket per readable resource. */
@Controller('realtime')
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Post('ticket')
  @HttpCode(201)
  @RequireActor()
  async createRealtimeTicket(@CurrentActor() actor: Actor, @Body(new ZodPipe(TicketInput)) body: z.infer<typeof TicketInput>) {
    return ok(await this.realtime.issue(actor, body.resourceType, body.resourceId));
  }
}
