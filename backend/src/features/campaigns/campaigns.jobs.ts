import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../core/jobs/job-registry';
import { CAMPAIGNS_END_JOB, CampaignsService } from './campaigns.service';

/** Job `campaigns.end-expired`: persists ENDED for published/paused campaigns whose served version ended. */
@Injectable()
export class CampaignsJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobRegistry,
    private readonly campaigns: CampaignsService,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: CAMPAIGNS_END_JOB, intervalMs: 60_000, run: async () => void (await this.campaigns.endExpired()) });
  }
}
