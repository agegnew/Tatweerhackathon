'use client';

import { use } from 'react';
import { HelpCasePage } from '@/features/support';

export default function Page({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = use(params);
  return <HelpCasePage key={caseId} caseId={caseId} />;
}
