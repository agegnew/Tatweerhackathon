'use client';

// Unmatched URL (/admin/<region>/foo, /admin/<region>/verifications/<id>/x, …): a calm 404 in the app's language with
// one way back, so a standalone (installed) app never dead-ends. Inside a region the person administers it leads back
// to that region's Overview; otherwise to the region picker (which sends a signed-out person to sign-in).
import { usePathname } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { ButtonLink, EmptyState } from '@liwa/ui';
import { IconExplore } from '@liwa/ui/icons';
import { coreCopy } from '@/core/copy';
import { UUID_RE } from '@/core/sections';
import { useSession } from '@/core/session';
import { BarePage, LanguageButton } from '@/core/shell/no-access';

export default function NotFound() {
  const t = useT(coreCopy);
  const pathname = usePathname() ?? '/';
  const { access } = useSession();
  const first = pathname.split('/').filter(Boolean)[0] ?? '';
  const inRegion = UUID_RE.test(first) && Boolean(access?.regionMemberships.some((g) => g.regionId === first));
  const hasRegions = (access?.regionMemberships.length ?? 0) > 0;

  return (
    <BarePage top={<LanguageButton />}>
      <EmptyState
        as="h1"
        centered
        icon={<IconExplore size={26} />}
        title={t('error.pageNotFoundTitle')}
        body={t('error.pageNotFoundBody')}
        action={
          inRegion ? (
            <ButtonLink href={`/${first}`} variant="primary">
              {t('access.backToOverview')}
            </ButtonLink>
          ) : (
            <ButtonLink href="/" variant="primary">
              {hasRegions ? t('access.chooseRegion') : t('error.pageNotFoundAction')}
            </ButtonLink>
          )
        }
        secondaryAction={
          inRegion && hasRegions ? (
            <ButtonLink href="/" variant="ghost">
              {t('access.chooseRegion')}
            </ButtonLink>
          ) : undefined
        }
      />
    </BarePage>
  );
}
