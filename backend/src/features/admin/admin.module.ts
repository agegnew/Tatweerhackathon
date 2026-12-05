import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** Region-scoped administrative endpoints for verification review, suspension and audit (BE-035). */
@Module({
  imports: [MembershipsModule, BusinessesModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
