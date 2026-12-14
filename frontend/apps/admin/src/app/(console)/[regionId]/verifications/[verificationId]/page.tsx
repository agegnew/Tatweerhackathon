'use client';

import { use } from 'react';
import { VerificationReviewPage } from '@/features/verification';

export default function Page({ params }: { params: Promise<{ verificationId: string }> }) {
  const { verificationId } = use(params);
  return <VerificationReviewPage key={verificationId} verificationId={verificationId} />;
}
