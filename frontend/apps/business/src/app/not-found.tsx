'use client';

// App-level unmatched URL (design §4.4), also used for sections that are not built yet.
import { ButtonLink, EmptyState } from '@liwa/ui';
import { IconExplore } from '@liwa/ui/icons';
import { useCoreT } from '@/core/labels';
import { Frame } from '@/core/shell/frame';

export default function NotFound() {
  const t = useCoreT();
  return (
    <Frame>
      <EmptyState
        as="h1"
        centered
        icon={<IconExplore size={26} />}
        title={t('errorPage.notFoundTitle')}
        body={t('errorPage.notFoundBody')}
        action={
          <ButtonLink href="/" variant="primary">
            {t('errorPage.toWorkspace')}
          </ButtonLink>
        }
      />
    </Frame>
  );
}
