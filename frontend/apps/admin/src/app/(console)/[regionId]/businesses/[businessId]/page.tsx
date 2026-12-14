'use client';

import { use } from 'react';
import { BusinessDetailPage } from '@/features/businesses';

export default function Page({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  return <BusinessDetailPage key={businessId} businessId={businessId} />;
}
