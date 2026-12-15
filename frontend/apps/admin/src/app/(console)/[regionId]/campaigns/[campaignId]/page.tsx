'use client';

import { use } from 'react';
import { CampaignDetailPage } from '@/features/campaigns';

export default function Page({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = use(params);
  return <CampaignDetailPage key={campaignId} campaignId={campaignId} />;
}
