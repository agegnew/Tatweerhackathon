import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AiDraftInput, AiDraftInputDto, ContentAssistService, PhotoDraftInput, PhotoDraftInputDto } from './content-assist.service';

@Controller('businesses/:businessId')
export class ContentAssistController {
  constructor(private readonly service: ContentAssistService) {}

  /** createAiDraft — content.write; idempotent; the draft is never applied or published automatically. */
  @Post('content-drafts')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createAiDraft')
  async createAiDraft(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(AiDraftInput)) body: AiDraftInputDto,
  ) {
    return ok(await this.service.createDraft(actor, businessId, body));
  }

  /** createPhotoDraft — products.write; idempotent; returns form fields only, nothing is created or published. */
  @Post('product-drafts')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createPhotoDraft')
  async createPhotoDraft(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(PhotoDraftInput)) body: PhotoDraftInputDto,
  ) {
    return ok(await this.service.createPhotoDraft(actor, businessId, body));
  }
}
