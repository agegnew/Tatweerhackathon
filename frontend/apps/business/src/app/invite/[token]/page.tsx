import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BootScreen } from '@/core/shell/boot-screen';
import { InvitePage } from '@/features/invite';

export const metadata: Metadata = { title: 'Team invitation', referrer: 'no-referrer' };

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<BootScreen />}>
      <InvitePage params={params} />
    </Suspense>
  );
}
