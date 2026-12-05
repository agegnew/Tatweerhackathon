import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

/**
 * BE-007 inventory: balances, append-only movements and checkout reservations.
 * Exports InventoryService (hold/release/consume/extend/restock/availability) for the sale loop.
 * Job: inventory.expire-holds.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
