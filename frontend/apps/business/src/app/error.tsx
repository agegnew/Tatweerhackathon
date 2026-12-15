'use client';

import { Frame } from '@/core/shell/frame';
import { PageError } from '@/core/shell/page-error';

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <Frame>
      <PageError error={error} retry={retry} homeHref="/" />
    </Frame>
  );
}
