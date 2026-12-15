import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { DEFAULT_PAGE_SIZE, list, MAX_PAGE_SIZE, ok } from '../../core/http/pagination';
import { zQueryInt, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { RoutesService } from './routes.service';

const zPoint = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** RouteRequest (OpenAPI): bounded request size; unknown fields rejected. */
export const RouteRequest = z.strictObject({
  regionId: z.uuid(),
  start: zPoint,
  startsAt: z.iso.datetime({ offset: true }),
  availableMinutes: z.number().int().min(15).max(1440),
  /** 0 = zero intended spend; omitted = unspecified. */
  budgetMinor: z.number().int().min(0).max(9_000_000_000_000).optional(),
  interests: z.array(z.string().max(100)).max(10),
  travelMode: z.enum(['DRIVING', 'WALKING']),
  maxStops: z.number().int().min(1).max(8).optional(),
  challengeIds: z.array(z.uuid()).max(10).optional(),
  preferBusinessIds: z.array(z.uuid()).max(8).optional(),
  avoidBusinessIds: z.array(z.uuid()).max(20).optional(),
});
type RouteRequest = z.infer<typeof RouteRequest>;

const SaveRouteBody = z.strictObject({ previewId: z.uuid() });

const SavedRoutesQuery = z.strictObject({
  cursor: z.string().min(1).max(200).optional(),
  limit: zQueryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

/** Smart Explorer Route preview (`POST /routes/preview`, previewRoute). Public; CSRF via guest or user session. */
@Controller('routes')
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  @Post('preview')
  @HttpCode(200)
  async previewRoute(@CurrentActor() actor: Actor, @Body(new ZodPipe(RouteRequest)) body: RouteRequest) {
    return ok(await this.routes.preview(actor, body));
  }
}

/** Own saved itineraries (`POST|GET /me/routes`, saveRoute / listSavedRoutes). */
@Controller('me/routes')
@RequireUser()
export class MyRoutesController {
  constructor(private readonly routes: RoutesService) {}

  @Post()
  @HttpCode(201)
  @Idempotent('saveRoute')
  async saveRoute(@CurrentActor() actor: Actor, @Body(new ZodPipe(SaveRouteBody)) body: z.infer<typeof SaveRouteBody>) {
    return ok(await this.routes.save(actor, body.previewId));
  }

  @Get()
  async listSavedRoutes(@CurrentActor() actor: Actor, @Query(new ZodPipe(SavedRoutesQuery)) query: z.infer<typeof SavedRoutesQuery>) {
    const page = await this.routes.listSaved(actor, query);
    return list(page.items, page.nextCursor);
  }
}
