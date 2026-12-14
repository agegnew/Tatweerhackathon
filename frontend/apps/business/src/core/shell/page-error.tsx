'use client';

// Error boundary body (design §4.5): plain words, "Try again", a way home, and the digest as reference.
import { useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState } from '@liwa/ui';
import { IconAlert } from '@liwa/ui/icons';
import { useCoreT } from '../labels';

export function PageError({ error, retry, homeHref }: { error: unknown; retry: () => void; homeHref: string }) {
  const t = useCoreT();
  const tc = useT();
  const digest = error instanceof Error && 'digest' in error && typeof error.digest === 'string' ? error.digest : null;
  return (
    <div role="alert">
      <EmptyState
        as="h1"
        centered
        icon={<IconAlert size={26} />}
        title={t('errorPage.title')}
        body={digest ? `${t('errorPage.body')} ${t('errorPage.reference', { id: digest.slice(0, 8) })}` : t('errorPage.body')}
        action={
          <Button variant="primary" onClick={retry}>
            {tc('ui.retry')}
          </Button>
        }
        secondaryAction={
          <ButtonLink href={homeHref} variant="ghost">
            {t('errorPage.home')}
          </ButtonLink>
        }
      />
    </div>
  );
}
