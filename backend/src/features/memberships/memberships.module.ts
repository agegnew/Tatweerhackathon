import { Module } from '@nestjs/common';
import { AccessService } from './access.service';

/**
 * Scoped access resolution. Membership invitation/revocation endpoints are added by the businesses
 * workstream (BE-004/BE-005) and must use AccessService for every decision.
 */
@Module({
  providers: [AccessService],
  exports: [AccessService],
})
export class MembershipsModule {}
