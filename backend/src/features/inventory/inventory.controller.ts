import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { InventoryService } from './inventory.service';

const InventoryQuery = z.strictObject({
  branchId: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** OpenAPI InventoryAdjustment. */
const InventoryAdjustment = z.strictObject({
  variantId: z.uuid(),
  branchId: z.uuid(),
  quantityDelta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((v) => v !== 0, 'quantityDelta must not be zero'),
  reason: z.string().trim().min(3).max(500),
});

@Controller('businesses/:businessId/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  /** getInventory — inventory.read (branch-scoped). */
  @Get()
  @RequireUser()
  async getInventory(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(InventoryQuery)) query: z.infer<typeof InventoryQuery>,
  ) {
    const page = await this.inventory.list(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** adjustInventory — inventory.adjust; reason required; idempotent. */
  @Post('adjustments')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('adjustInventory')
  async adjustInventory(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(InventoryAdjustment)) body: z.infer<typeof InventoryAdjustment>,
  ) {
    return ok(await this.inventory.adjust(actor, businessId, body));
  }
}
