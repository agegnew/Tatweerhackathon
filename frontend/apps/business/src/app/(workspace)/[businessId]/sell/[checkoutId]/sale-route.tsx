'use client';

import { use } from 'react';
import { SalePage } from '@/features/sell';

export function SaleRoute({ params }: { params: Promise<{ businessId: string; checkoutId: string }> }) {
  const { checkoutId } = use(params);
  return <SalePage checkoutId={checkoutId} />;
}
