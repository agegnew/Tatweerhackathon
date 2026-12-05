import { Controller, Get, Header, Query } from '@nestjs/common';
import { list } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { ListBusinessesQuery, ListMapLocationsQuery } from './discovery.queries';
import { DiscoveryService } from './discovery.service';

/**
 * Public business discovery list (`GET /businesses`, listBusinesses). The businesses feature owns
 * POST /businesses and GET /businesses/{businessId}; Nest merges both controllers under the same path.
 */
@Controller('businesses')
export class BusinessDiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async listBusinesses(@Query(new ZodPipe(ListBusinessesQuery)) query: ListBusinessesQuery) {
    const page = await this.discovery.listBusinesses({
      regionId: query.regionId,
      categories: query.category,
      q: query.q || undefined,
      cursor: query.cursor,
      limit: query.limit,
    });
    return list(page.items, page.nextCursor);
  }
}

/** Public map pins (`GET /map/locations`, listMapLocations). */
@Controller('map')
export class MapController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get('locations')
  @Header('Cache-Control', 'public, max-age=60')
  async listMapLocations(@Query(new ZodPipe(ListMapLocationsQuery)) query: ListMapLocationsQuery) {
    const page = await this.discovery.listMapLocations({
      regionId: query.regionId,
      bbox: query.bbox,
      openNow: query.openNow === 'true',
      categories: query.category,
      cursor: query.cursor,
      limit: query.limit,
    });
    return list(page.items, page.nextCursor);
  }
}
