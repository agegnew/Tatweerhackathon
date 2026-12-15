'use client';

// Access states (design §4.2–4.3, admin-ops §2.6, F9): a section the grant can't see, a region the person isn't a member
// of (or whose grant just ended), and an account with no admin grant at all. Calm, one way forward each.
import type { ReactNode } from 'react';
import { useLanguageSwitch, useT } from '@liwa/i18n';
import { BrandMark, Button, ButtonLink, EmptyState } from '@liwa/ui';
import { IconCheck, IconShield } from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { coreCopy } from '../copy';
import { permissionKey, type RegionPermission } from '../sections';
import { useSession } from '../session';
import s from './shell.module.css';

export function useRoleLabel() {
  const t = useT(coreCopy);
  return (role: string) => {
    const known = ['OWNER', 'MANAGER', 'STAFF', 'COMMUNITY_ADMIN', 'REVIEWER', 'SUPPORT', 'ANALYST'];
    return known.includes(role) ? t(`role.${role}` as 'role.COMMUNITY_ADMIN') : role.replace(/_/g, ' ').toLowerCase();
  };
}

/** A hidden section opened by URL: no API call is made. */
export function NoSectionAccess({
  section,
  region,
  role,
  needs,
  overviewHref,
}: {
  section: string;
  region: string;
  role: string;
  needs: readonly RegionPermission[];
  overviewHref: string;
}) {
  const t = useT(coreCopy);
  const roleLabel = useRoleLabel();
  return (
    <EmptyState
      centered
      icon={<IconShield size={28} />}
      title={t('access.sectionTitle', { section, region })}
      body={
        <span style={{ display: 'grid', gap: '0.75rem', justifyItems: 'center' }}>
          <span>{t('access.sectionBody', { role: roleLabel(role) })}</span>
          {needs.length > 0 && (
            <span style={{ display: 'grid', gap: '0.35rem' }}>
              <span>{t('access.sectionNeeds')}</span>
              <ul className={s.needs}>
                {needs.map((p) => (
                  <li key={p}>
                    <IconCheck size={16} />
                    {t(permissionKey(p) as 'perm.businesses.verify')}
                  </li>
                ))}
              </ul>
            </span>
          )}
        </span>
      }
      action={
        <ButtonLink href={overviewHref} variant="secondary">
          {t('access.backToOverview')}
        </ButtonLink>
      }
    />
  );
}

/** Wrapper for full-page states outside the shell (no region chosen yet). */
export function BarePage({ children, top }: { children: ReactNode; top?: ReactNode }) {
  return (
    <div className={s.bare}>
      <div className={s.bareTop}>
        <BrandMark app="admin" />
        {top}
      </div>
      <main className={s.bareMain} id="main">
        {children}
      </main>
    </div>
  );
}

/** Region not assigned (404 for the API), unknown id, or a grant that ended while the page was open. */
export function NoRegionAccess({ kind, regionName }: { kind: 'not-member' | 'not-found' | 'ended'; regionName?: string }) {
  const t = useT(coreCopy);
  const { access } = useSession();
  const hasOther = (access?.regionMemberships.length ?? 0) > 0;
  const title =
    kind === 'ended' ? t('access.ended', { region: regionName ?? '' }) : kind === 'not-found' ? t('access.notFoundTitle') : t('access.notMemberTitle');
  const body = kind === 'not-found' ? t('access.notFoundBody') : t('access.notMemberBody');
  return (
    <BarePage top={<LanguageButton />}>
      <EmptyState
        centered
        as="h1"
        icon={<IconShield size={28} />}
        title={title}
        body={body}
        action={
          hasOther ? (
            <ButtonLink href="/" variant="primary">
              {t('access.chooseRegion')}
            </ButtonLink>
          ) : undefined
        }
      />
    </BarePage>
  );
}

/** Signed in, but no region grant at all. */
export function NoAdminAccess() {
  const t = useT(coreCopy);
  const { access, signOut } = useSession();
  const hasBusiness = (access?.businessMemberships.length ?? 0) > 0;
  return (
    <BarePage top={<LanguageButton />}>
      <EmptyState
        centered
        as="h1"
        icon={<IconShield size={28} />}
        title={t('access.noAdminTitle')}
        body={t('access.noAdminBody')}
        action={
          <Button variant="primary" onClick={() => void signOut()}>
            {t('access.anotherAccount')}
          </Button>
        }
        secondaryAction={
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'center' }}>
            <a className={s.langButton} href={appUrl('customer', '/')}>
              {t('menu.openVisitor')}
            </a>
            {hasBusiness && (
              <a className={s.langButton} href={appUrl('business', '/')}>
                {t('menu.openBusiness')}
              </a>
            )}
          </span>
        }
      />
    </BarePage>
  );
}

export function LanguageButton() {
  const sw = useLanguageSwitch();
  return (
    <button type="button" className={s.langButton} onClick={sw.toggle} aria-label={sw.ariaLabel} lang={sw.other}>
      {sw.label}
    </button>
  );
}
