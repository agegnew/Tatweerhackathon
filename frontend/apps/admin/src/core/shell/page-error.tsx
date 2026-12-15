'use client';

// Error boundary body (design §4.5): plain words in the app's language, "Try again", one way home, and the error
// digest as the reference to quote. Used by app/error.tsx (no chrome) and [regionId]/error.tsx (inside the shell).
import { useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState } from '@liwa/ui';
import { IconAlert } from '@liwa/ui/icons';
import { coreCopy } from '../copy';

export function PageError({ error, retry, homeHref, homeLabel }: { error: unknown; retry: () => void; homeHref: string; homeLabel: string }) {
  const t = useT(coreCopy);
  const digest = error instanceof Error && 'digest' in error && typeof error.digest === 'string' ? error.digest : null;
  return (
    <div role="alert">
      <EmptyState
        as="h1"
        centered
        icon={<IconAlert size={26} />}
        title={t('error.title')}
        body={digest ? `${t('error.body')} ${t('error.reference', { ref: digest.slice(0, 8) })}` : t('error.body')}
        action={
          <Button variant="primary" onClick={retry}>
            {t('error.tryAgain')}
          </Button>
        }
        secondaryAction={
          <ButtonLink href={homeHref} variant="ghost">
            {homeLabel}
          </ButtonLink>
        }
      />
    </div>
  );
}
