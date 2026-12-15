'use client';

// Region index: the Impact dashboard (admin-programs §2.1). It embeds Needs attention and Activity from the overview;
// members without region.analytics.read see the "Your work" overview instead.
import { ImpactIndexPage } from '@/features/impact';

export default function RegionIndexPage() {
  return <ImpactIndexPage />;
}
