'use client';

// App-level error boundary (sign-in, region picker, and anything that fails outside a region): Try again, or start
// over from the region picker.
import { useT } from '@liwa/i18n';
import { coreCopy } from '@/core/copy';
import { BarePage, LanguageButton } from '@/core/shell/no-access';
import { PageError } from '@/core/shell/page-error';

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT(coreCopy);
  return (
    <BarePage top={<LanguageButton />}>
      <PageError error={error} retry={retry} homeHref="/" homeLabel={t('error.pageNotFoundAction')} />
    </BarePage>
  );
}
