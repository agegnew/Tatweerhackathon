'use client';

import { useBusiness } from '@/core/business';
import { PageError } from '@/core/shell/page-error';

// Keeps the shell visible when a section fails.
export default function SectionError({ error, retry }: { error: unknown; retry: () => void }) {
  const { businessId } = useBusiness();
  return <PageError error={error} retry={retry} homeHref={`/${businessId}`} />;
}
