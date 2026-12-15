'use client';

// notFound() inside a business section (an id that is gone or not part of this business): stays in the shell.
import { ButtonLink, EmptyState } from '@liwa/ui';
import { IconExplore } from '@liwa/ui/icons';
import { useOptionalBusiness } from '@/core/business';
import { useCoreT } from '@/core/labels';

export default function SectionNotFound() {
  const t = useCoreT();
  const biz = useOptionalBusiness();
  return (
    <EmptyState
      as="h1"
      centered
      icon={<IconExplore size={26} />}
      title={t('errorPage.notFoundTitle')}
      body={t('errorPage.notFoundBody')}
      action={
        <ButtonLink href={biz ? `/${biz.businessId}` : '/'} variant="primary">
          {t('errorPage.home')}
        </ButtonLink>
      }
    />
  );
}
