import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { MakerNotesController, ProductMakerController } from './maker-notes.controller';
import { MakerNotesService } from './maker-notes.service';

/** Meet the maker: one short message (and optional voice recording) per shop, for the page behind a product sticker. */
@Module({
  imports: [MembershipsModule],
  controllers: [MakerNotesController, ProductMakerController],
  providers: [MakerNotesService],
})
export class MakerNotesModule {}
