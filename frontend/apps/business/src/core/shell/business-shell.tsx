'use client';

// The workspace of one business (biz-core §2.5–§2.7, design §3.2):
//   phones/tablets: frosted top bar (mark · business switcher · demo chip · avatar), status banner, content,
//                   bottom tab bar Home · Sell · Orders · X · More;
//   desktop:        248px side nav on the inline-start side with grouped sections, the context card and the account.
// It also guards every section by permission: a page of any area opened by URL without the permission shows
// <NoAccess kind="section" /> and makes no API call. Pages that are not built yet fall through to Next's 404.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { use, useEffect, useState, type ReactNode } from 'react';
import { useLocale } from '@liwa/i18n';
import { Avatar, BrandMark, ButtonLink, DemoBadge, ErrorState } from '@liwa/ui';
import { IconChevronDown, IconGrid, IconPlus } from '@liwa/ui/icons';
import { BusinessProvider, useBusiness, useBusinessGate } from '../business';
import { primeBusinessName } from '../business-names';
import { useCoreT } from '../labels';
import { NAV_GROUPS, canSeeSection, sectionForPath, sectionHref, tabBarSections, visibleSections } from '../permissions';
import { useSession } from '../session';
import { AccountRows } from './account-rows';
import { AccountSheet } from './account-sheet';
import { BootScreen } from './boot-screen';
import { Frame } from './frame';
import { MoreSheet } from './more-sheet';
import { SectionIcon } from './nav-icons';
import { NoAccess } from './no-access';
import { useScopeLabel } from './scope';
import { StatusBanner } from './status-banner';
import { SwitcherSheet } from './switcher-sheet';
import s from './shell.module.css';

/** Mounted by app/(workspace)/[businessId]/layout.tsx (inside <RequireSession>), keyed by the business id. */
export function BusinessWorkspace({ params, children }: { params: Promise<{ businessId: string }>; children: ReactNode }) {
  const { businessId } = use(params);
  return (
    <BusinessGate key={businessId} businessId={businessId}>
      {children}
    </BusinessGate>
  );
}

function BusinessGate({ businessId, children }: { businessId: string; children: ReactNode }) {
  const t = useCoreT();
  const gate = useBusinessGate(businessId);

  if (gate.phase === 'invalid' || gate.phase === 'not-member') {
    return (
      <Frame>
        <NoAccess kind={gate.phase === 'invalid' ? 'not-found' : 'not-member'} />
      </Frame>
    );
  }
  if (gate.phase === 'loading') return <BootScreen label={t('boot.checking')} />;
  if (gate.phase === 'error') {
    return (
      <Frame>
        <ErrorState error={gate.error} onRetry={gate.retry} />
      </Frame>
    );
  }
  return (
    <BusinessProvider value={gate.value}>
      <Chrome>{children}</Chrome>
    </BusinessProvider>
  );
}

type OpenSheet = 'none' | 'switch' | 'more' | 'account';

function Chrome({ children }: { children: ReactNode }) {
  const t = useCoreT();
  const { locale } = useLocale();
  const pathname = usePathname();
  const { me } = useSession();
  const biz = useBusiness();
  const scopeLabel = useScopeLabel();
  const [sheet, setSheet] = useState<OpenSheet>('none');
  const close = () => setSheet('none');

  const { businessId, business, permissions } = biz;
  useEffect(() => {
    primeBusinessName(business);
  }, [business]);

  const section = sectionForPath(pathname, businessId);
  const allowed = !section || canSeeSection(permissions, section.id);
  const visible = visibleSections(permissions);
  const tabs = tabBarSections(permissions);
  const tabCurrent = section && tabs.includes(section.id) ? section.id : section ? 'more' : null;

  const name = locale === 'ar' && business.name.ar ? business.name.ar : business.name.en;
  const nameLang = locale === 'ar' && business.name.ar ? 'ar' : 'en';
  const branchLine = biz.activeBranch && biz.branches.length > 1 ? biz.activeBranch.name : scopeLabel(biz.membership, biz.branches);

  return (
    <div className={s.app}>
      <a className={s.skip} href="#main">
        {t('shell.skip')}
      </a>

      {/* Desktop side nav */}
      <aside className={s.side}>
        <Link href={sectionHref(businessId, 'home')} className={s.sideBrand} aria-label={t('brand.home')}>
          <BrandMark app="business" />
          <DemoBadge />
        </Link>
        <button type="button" className={s.contextCard} onClick={() => setSheet('switch')} aria-haspopup="dialog">
          <span className={s.switcherName} lang={nameLang}>
            {name}
          </span>
          <span className={s.switcherCaption}>{branchLine}</span>
          <IconChevronDown size={18} className={s.switcherChevron} aria-hidden="true" />
        </button>
        {canSeeSection(permissions, 'sell') && (
          <ButtonLink href={sectionHref(businessId, 'sell')} variant="primary" block className={s.newSale} iconStart={<IconPlus size={18} />}>
            {t('nav.newSale')}
          </ButtonLink>
        )}
        <nav aria-label={t('nav.main')}>
          {NAV_GROUPS.map((g) => {
            const items = visible.filter((d) => d.group === g);
            if (items.length === 0) return null;
            return (
              <div key={g}>
                <h2 className={s.groupLabel}>{t(`navGroup.${g}`)}</h2>
                <div className={s.navList}>
                  {items.map((d) => (
                    <Link
                      key={d.id}
                      href={sectionHref(businessId, d.id)}
                      className={s.navLink}
                      aria-current={section?.id === d.id ? 'page' : undefined}
                    >
                      <SectionIcon id={d.id} size={20} />
                      {t(`nav.${d.id}`)}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
        <div className={s.sideFooter}>
          <div className={s.userRow}>
            <Avatar name={me?.displayName} size={36} />
            <div className={s.rowText}>
              <span className={s.userName} dir="auto">
                {me?.displayName}
              </span>
              <span className={s.userCaption}>{t('shell.roleScope', { role: t(`role.${biz.role}`), scope: scopeLabel(biz.membership, biz.branches) })}</span>
            </div>
          </div>
          <AccountRows />
        </div>
      </aside>

      <div className={s.column}>
        {/* Phone and tablet top bar */}
        <header className={s.topbar}>
          <Link href={sectionHref(businessId, 'home')} className={s.markTile} aria-label={t('brand.home')}>
            <span lang="ar">ل</span>
          </Link>
          <button type="button" className={s.switcher} onClick={() => setSheet('switch')} aria-haspopup="dialog" aria-label={`${t('shell.switchBusiness')}: ${name}`}>
            <span className={s.switcherName} lang={nameLang}>
              {name}
            </span>
            <span className={s.switcherCaption}>{branchLine}</span>
            <IconChevronDown size={18} className={s.switcherChevron} aria-hidden="true" />
          </button>
          <div className={s.topActions}>
            <DemoBadge className={s.topDemo} />
            <button
              type="button"
              className={s.avatarButton}
              onClick={() => setSheet('account')}
              aria-haspopup="dialog"
              aria-label={t('shell.accountMenu', { name: me?.displayName ?? '' })}
            >
              <Avatar name={me?.displayName} size={36} />
            </button>
          </div>
        </header>

        <StatusBanner />

        <main id="main" tabIndex={-1} className={s.main}>
          {allowed ? children : <NoAccess kind="section" section={section!.id} />}
        </main>
      </div>

      {/* Phone and tablet tab bar */}
      <nav className={s.tabbar} aria-label={t('nav.main')}>
        {tabs.map((id) => (
          <Link key={id} href={sectionHref(businessId, id)} className={s.tab} aria-current={tabCurrent === id ? 'page' : undefined}>
            <span className={s.tabIcon}>
              {id === 'sell' ? (
                <span className={s.sellPill}>
                  <SectionIcon id="sell" size={20} />
                </span>
              ) : (
                <SectionIcon id={id} />
              )}
            </span>
            <span className={s.tabLabel}>{t(`nav.${id}`)}</span>
          </Link>
        ))}
        <button
          type="button"
          className={s.tab}
          onClick={() => setSheet('more')}
          aria-haspopup="dialog"
          aria-current={tabCurrent === 'more' ? 'page' : undefined}
        >
          <span className={s.tabIcon}>
            <IconGrid size={22} aria-hidden="true" />
          </span>
          <span className={s.tabLabel}>{t('nav.more')}</span>
        </button>
      </nav>

      <SwitcherSheet open={sheet === 'switch'} onClose={close} />
      <MoreSheet open={sheet === 'more'} onClose={close} onSwitch={() => setSheet('switch')} />
      <AccountSheet open={sheet === 'account'} onClose={close} />
    </div>
  );
}
