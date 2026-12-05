import { Controller, Get, Header } from '@nestjs/common';
import { list } from '../../core/http/pagination';
import { RegionsService } from './regions.service';

@Controller('regions')
export class RegionsController {
  constructor(private readonly regions: RegionsService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async listRegions() {
    return list(await this.regions.listActive());
  }
}
