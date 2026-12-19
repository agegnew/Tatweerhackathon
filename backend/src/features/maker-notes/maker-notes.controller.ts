import { Body, Controller, Get, Header, Param, Put } from '@nestjs/common';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { MakerNoteInput, MakerNoteInputSchema } from './maker-notes.schemas';
import { MakerNotesService } from './maker-notes.service';

/** Meet the maker (not in the public contract yet): the shop's short message behind the sticker on its products. */
@Controller('businesses/:businessId')
export class MakerNotesController {
  constructor(private readonly notes: MakerNotesService) {}

  @Get('maker-note')
  @Header('Cache-Control', 'public, max-age=60')
  async get(@Param('businessId') businessId: string) {
    return ok(await this.notes.getPublic(businessId));
  }

  @Get('management/maker-note')
  @RequireUser()
  async getManaged(@CurrentActor() actor: Actor, @Param('businessId') businessId: string) {
    return ok(await this.notes.getManaged(actor, businessId));
  }

  @Put('maker-note')
  @RequireUser()
  async put(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Body(new ZodPipe(MakerNoteInputSchema)) body: MakerNoteInput) {
    return ok(await this.notes.put(actor, businessId, body));
  }
}

/** The page a sticker opens knows one thing, the product. */
@Controller('products/:productId')
export class ProductMakerController {
  constructor(private readonly notes: MakerNotesService) {}

  @Get('maker')
  @Header('Cache-Control', 'public, max-age=60')
  async get(@Param('productId') productId: string) {
    return ok(await this.notes.makerOf(productId));
  }
}
