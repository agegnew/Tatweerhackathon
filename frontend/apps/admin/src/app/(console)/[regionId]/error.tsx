'use client';

// A region screen that fails to render keeps the shell (this boundary sits inside [regionId]/layout.tsx): the tab bar,
// the top bar's back arrow and the side nav stay usable, with Try again and a way to the region's Overview.
import { useT } from '@liwa/i18n';
import { coreCopy } from '@/core/copy';
import { useRegion } from '@/core/region';
import { PageError } from '@/core/shell/page-error';

export default function RegionError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT(coreCopy);
  const { regionId } = useRegion();
  return <PageError error={error} retry={retry} homeHref={`/${regionId}`} homeLabel={t('error.home')} />;
}
