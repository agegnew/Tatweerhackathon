import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';
import { BusinessLifecycleService } from './business-lifecycle.service';
import { BusinessesController } from './businesses.controller';
import { BusinessesService } from './businesses.service';

/**
 * Businesses, branches, hours/exceptions and verification submissions (BE-005). Owns the tables
 * businesses, business_verifications, branches, branch_hours and branch_exceptions.
 * Exported: BusinessesService (findPublicBusiness, load…), BusinessLifecycleService (regional status
 * commands used by the admin feature) and BranchesService.
 */
@Module({
  imports: [MembershipsModule, MediaModule],
  controllers: [BusinessesController, BranchesController],
  providers: [BusinessesService, BusinessLifecycleService, BranchesService],
  exports: [BusinessesService, BusinessLifecycleService, BranchesService],
})
export class BusinessesModule {}
