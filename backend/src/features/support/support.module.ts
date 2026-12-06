import { Module } from '@nestjs/common';
import { SupportPrivacyContributor } from './support.privacy';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { SupportAdminController, SupportCasesController } from './support.controller';
import { SupportService } from './support.service';

/**
 * Support cases (BE-035 support part, RQ-038). Owns support_cases; reads orders only through the exported
 * OrdersService and never writes order, payment or refund records. Publishes no events.
 */
@Module({
  imports: [MembershipsModule, OrdersModule],
  controllers: [SupportCasesController, SupportAdminController],
  providers: [SupportService, SupportPrivacyContributor],
  exports: [SupportService],
})
export class SupportModule {}
