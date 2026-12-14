'use client';

import { use, type ReactNode } from 'react';
import { RegionGate } from '@/core/shell/region-gate';

// key={regionId}: switching regions remounts the region context and every page below it (admin-ops §2.5).
export default function RegionLayout({ children, params }: { children: ReactNode; params: Promise<{ regionId: string }> }) {
  const { regionId } = use(params);
  return (
    <RegionGate key={regionId} regionId={regionId}>
      {children}
    </RegionGate>
  );
}
