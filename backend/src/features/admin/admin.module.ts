import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { RegionsModule } from '../regions/regions.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { PlatformAdminController } from './platform-admin.controller';
import { PlatformAdminService } from './platform-admin.service';

/**
 * Region-scoped administrative endpoints for verification review, suspension and audit (BE-035), plus platform
 * administration of regions and regional admin grants (BE-004/BE-035).
 */
@Module({
  imports: [MembershipsModule, BusinessesModule, RegionsModule],
  controllers: [AdminController, PlatformAdminController],
  providers: [AdminService, PlatformAdminService],
})
export class AdminModule {}
