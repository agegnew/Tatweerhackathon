'use client';

import { use } from 'react';
import { ReportPage } from '@/features/moderation';

export default function Page({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = use(params);
  return <ReportPage key={reportId} reportId={reportId} />;
}
