import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { GuideService } from './guide.service';
import { GuideChatInput, GuideChatInputDto, RouteAssistantInput, RouteAssistantInputDto } from './guide.schemas';

/**
 * Liwa Guide (AI). Public like the route preview: a guest or user session is required (CSRF), nothing is stored
 * except the route preview a planned route creates (same rules as POST /routes/preview).
 */
@Controller()
export class GuideController {
  constructor(private readonly guide: GuideService) {}

  /** askGuide — one guide turn over a client-held conversation. */
  @Post('guide/messages')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async askGuide(@CurrentActor() actor: Actor, @Body(new ZodPipe(GuideChatInput)) body: GuideChatInputDto) {
    return ok(await this.guide.chat(actor, body));
  }

  /** planRouteWithAssistant — natural-language request → deterministic route preview + explanation. */
  @Post('routes/assistant')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async planRouteWithAssistant(@CurrentActor() actor: Actor, @Body(new ZodPipe(RouteAssistantInput)) body: RouteAssistantInputDto) {
    return ok(await this.guide.planRoute(actor, body));
  }
}
