'use client';

// The admin chrome for one region (design §3.2–3.3, admin-ops §2.6–2.7): a 248px side nav from 1024px (groups,
// count badges, region switcher, account footer), and below that a frosted top bar plus the five-slot tab bar
// "Impact · Verify · Moderate · Campaigns · More". The scope line says which region every action applies to.
// On a sub-screen (a report, an application, an event editor…) the phone top bar swaps the brand for a back arrow and
// the region chip for the section title (_rulings §5), so an installed app never needs the browser's back button.
// A section the grant can't see renders the NoAccess card instead of its page, so the page makes no API call.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { pickText, useLanguageSwitch, useLocale, useT } from '@liwa/i18n';
import { Avatar, BrandMark, DemoBadge, Sheet } from '@liwa/ui';
import {
  ICON_FLIP_RTL,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconExternal,
  IconGlobe,
  IconGrid,
  IconLogOut,
  IconPin,
  IconUsers,
} from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { coreCopy } from '../copy';
import { regionDisplayName, useRegion, useRegionName } from '../region';
import {
  GROUPS,
  PHONE_TABS,
  parentPath,
  SECTIONS,
  sectionFor,
  sectionLabel,
  sectionPath,
  sectionVisible,
  segmentOf,
  visibleTabs,
  type SectionDef,
} from '../sections';
import { useSession } from '../session';
import { countText, useNavCounts, type NavCounts } from './nav-counts';
import { navIcon } from './nav-icon';
import { NoSectionAccess, useRoleLabel } from './no-access';
import s from './shell.module.css';

export function AdminShell({ children }: { children: ReactNode }) {
  const t = useT(coreCopy);
  const pathname = usePathname();
  const { regionId, can, role, region } = useRegion();
  const regionName = useRegionName();
  const counts = useNavCounts();
  const [sheet, setSheet] = useState<'more' | 'region' | 'account' | null>(null);

  const segment = segmentOf(pathname, regionId);
  const match = sectionFor(segment);
  const activeId = match?.section.id;
  const visible = useMemo(() => SECTIONS.filter((sec) => sectionVisible(sec, can)), [can]);

  // Guard: the section (or tab) exists but this grant can't see it.
  const guard = match && !sectionVisible(match.tab ?? match.section, can) ? match : undefined;
  const tabs = match?.section.tabs ? visibleTabs(match.section, can) : [];
  // Sub-screen: back to the section's list (to Overview when the section itself is out of reach).
  const parent = parentPath(pathname, regionId);
  const back = parent ? (guard ? `/${regionId}` : parent) : null;
  const title = match ? t(sectionLabel(match.section, can)) : '';
  const backTitle = guard ? t(sectionLabel(SECTIONS[0], can)) : title;

  return (
    <div className={s.app}>
      <a className={s.skip} href="#main">
        {t('ui.skipToContent')}
      </a>

      <SideNav visible={visible} activeId={activeId} counts={counts} onRegion={() => setSheet('region')} onAccount={() => setSheet('account')} />

      <div className={s.column}>
        <header className={s.topbar}>
          {back ? (
            <>
              <Link href={back} className={s.backButton} aria-label={t('nav.back', { section: backTitle })}>
                <IconChevronLeft size={24} className={ICON_FLIP_RTL} />
              </Link>
              <span className={s.topTitle}>{title}</span>
            </>
          ) : (
            <>
              <Link href={`/${regionId}`} className={s.brandLink} aria-label={t('app.name')}>
                <BrandMark app="admin" />
              </Link>
              <button type="button" className={s.chipButton} onClick={() => setSheet('region')} aria-label={t('region.open', { region: regionName })}>
                <IconPin size={16} />
                <span>{regionName}</span>
                <IconChevronDown size={16} />
              </button>
            </>
          )}
          <AccountButton onOpen={() => setSheet('account')} />
        </header>

        <div className={s.scope} role="note">
          <IconPin size={16} />
          <span>
            {region ? (
              t('scope.line', { region: regionName })
            ) : (
              <>
                {t('scope.line', { region: regionName })} {t('scope.inactive')}
              </>
            )}
          </span>
          <span style={{ marginInlineStart: 'auto' }}>
            <DemoBadge />
          </span>
        </div>

        {tabs.length > 1 && !guard && (
          <nav className={s.sectionTabs} aria-label={t(match!.section.label)}>
            {tabs.map((tab) => (
              <Link key={tab.segment} href={`/${regionId}/${tab.segment}`} className={s.sectionTab} aria-current={tab.segment === segment ? 'page' : undefined}>
                {t(tab.label)}
              </Link>
            ))}
          </nav>
        )}

        <main id="main" className={s.main} tabIndex={-1}>
          {guard ? (
            <NoSectionAccess
              section={t(guard.tab?.label ?? guard.section.label)}
              region={regionName}
              role={role}
              needs={(guard.tab ?? guard.section).anyOf}
              overviewHref={`/${regionId}`}
            />
          ) : (
            children
          )}
        </main>
      </div>

      <TabBar visible={visible} activeId={activeId} counts={counts} onMore={() => setSheet('more')} />

      <MoreSheet open={sheet === 'more'} onClose={() => setSheet(null)} visible={visible} activeId={activeId} counts={counts} />
      <RegionSheet open={sheet === 'region'} onClose={() => setSheet(null)} segment={segment} />
      <AccountSheet open={sheet === 'account'} onClose={() => setSheet(null)} />
    </div>
  );
}

function NavCount({ section, counts }: { section: SectionDef; counts: NavCounts }) {
  const t = useT(coreCopy);
  const n = section.badge ? counts[section.badge] : undefined;
  if (!n) return null;
  return (
    <span className={s.navCount} aria-label={t('nav.waiting', { count: n })}>
      {countText(n)}
    </span>
  );
}

function SideNav({
  visible,
  activeId,
  counts,
  onRegion,
  onAccount,
}: {
  visible: SectionDef[];
  activeId?: string;
  counts: NavCounts;
  onRegion: () => void;
  onAccount: () => void;
}) {
  const t = useT(coreCopy);
  const { regionId, can, role } = useRegion();
  const regionName = useRegionName();
  const roleLabel = useRoleLabel();
  const { me, signOut } = useSession();
  const lang = useLanguageSwitch();

  return (
    <aside className={s.sidebar} aria-label={t('nav.sections')}>
      <div className={s.brandRow}>
        <Link href={`/${regionId}`} className={s.brandLink} aria-label={t('app.name')}>
          <BrandMark app="admin" />
        </Link>
      </div>
      <button type="button" className={s.context} onClick={onRegion} aria-label={t('region.open', { region: regionName })}>
        <span className={s.contextText}>
          <span className={s.contextName}>{regionName}</span>
          <span className={s.contextCaption}>{roleLabel(role)}</span>
        </span>
        <IconChevronDown size={18} />
      </button>
      <nav aria-label={t('nav.main')}>
        {GROUPS.map((group) => {
          const items = visible.filter((sec) => sec.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              <div className={s.groupLabel}>{t(`group.${group}`)}</div>
              <div className={s.navList}>
                {items.map((sec) => (
                  <Link key={sec.id} href={sectionPath(regionId, sec, can)} className={s.navLink} aria-current={sec.id === activeId ? 'page' : undefined}>
                    {navIcon(sec.icon)}
                    <span className={s.navLabel}>{t(sectionLabel(sec, can))}</span>
                    <NavCount section={sec} counts={counts} />
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      <div className={s.sideFooter}>
        {/* Opens the account sheet: language, the visitor and business apps, and what signing out does. */}
        <button type="button" className={`${s.userRow} ${s.userButton}`} onClick={onAccount} aria-haspopup="dialog" title={t('menu.openMenu')}>
          <Avatar name={me?.displayName ?? ''} size={32} />
          <span className={s.userText}>
            <span className={s.userName}>{me?.displayName}</span>
            <span className={s.userRole}>{roleLabel(role)}</span>
          </span>
          <IconChevronDown size={16} />
        </button>
        <button type="button" className={s.footerButton} onClick={lang.toggle} aria-label={lang.ariaLabel}>
          <IconGlobe size={18} />
          <span lang={lang.other}>{lang.label}</span>
        </button>
        <button type="button" className={`${s.footerButton} ${s.danger}`} onClick={() => void signOut()}>
          <IconLogOut size={18} />
          <span>{t('menu.signOut')}</span>
        </button>
      </div>
    </aside>
  );
}

function TabBar({ visible, activeId, counts, onMore }: { visible: SectionDef[]; activeId?: string; counts: NavCounts; onMore: () => void }) {
  const t = useT(coreCopy);
  const { regionId, can } = useRegion();
  const slots = PHONE_TABS.map((id) => visible.find((sec) => sec.id === id)).filter((sec): sec is SectionDef => Boolean(sec));
  const inMore = activeId !== undefined && !slots.some((sec) => sec.id === activeId);
  return (
    <nav className={s.tabbar} aria-label={t('nav.main')}>
      {slots.map((sec) => {
        const n = sec.badge ? counts[sec.badge] : undefined;
        return (
          <Link key={sec.id} href={sectionPath(regionId, sec, can)} className={s.tab} aria-current={sec.id === activeId ? 'page' : undefined}>
            {navIcon(sec.icon, 22)}
            <span className={s.tabLabel}>{t(sectionLabel(sec, can, true))}</span>
            {n ? (
              <span className={s.tabBadge} aria-label={t('nav.waiting', { count: n })}>
                {countText(n)}
              </span>
            ) : null}
          </Link>
        );
      })}
      <button type="button" className={s.tab} onClick={onMore} aria-current={inMore ? 'page' : undefined} aria-haspopup="dialog">
        <IconGrid size={22} />
        <span className={s.tabLabel}>{t('nav.more')}</span>
      </button>
    </nav>
  );
}

function MoreSheet({
  open,
  onClose,
  visible,
  activeId,
  counts,
}: {
  open: boolean;
  onClose: () => void;
  visible: SectionDef[];
  activeId?: string;
  counts: NavCounts;
}) {
  const t = useT(coreCopy);
  const { regionId, can } = useRegion();
  const { signOut } = useSession();
  const lang = useLanguageSwitch();
  return (
    <Sheet open={open} onClose={onClose} title={t('nav.more')} variant="bottom">
      <nav className={s.sheetList} aria-label={t('nav.sections')}>
        {GROUPS.map((group) => {
          const items = visible.filter((sec) => sec.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} className={s.sheetList}>
              <div className={s.sheetGroup}>{t(`group.${group}`)}</div>
              {items.map((sec) => (
                <Link
                  key={sec.id}
                  href={sectionPath(regionId, sec, can)}
                  className={s.sheetRow}
                  aria-current={sec.id === activeId ? 'page' : undefined}
                  onClick={onClose}
                >
                  <span className={s.sheetIcon}>{navIcon(sec.icon)}</span>
                  <span className={s.sheetText}>{t(sectionLabel(sec, can))}</span>
                  <NavCount section={sec} counts={counts} />
                </Link>
              ))}
            </div>
          );
        })}
        <div className={s.sheetGroup} />
        <button type="button" className={s.sheetRow} onClick={lang.toggle} aria-label={lang.ariaLabel}>
          <span className={s.sheetIcon}>
            <IconGlobe size={20} />
          </span>
          <span className={s.sheetText} lang={lang.other}>
            {lang.label}
          </span>
        </button>
        <button type="button" className={`${s.sheetRow} ${s.danger}`} onClick={() => void signOut()}>
          <span className={s.sheetIcon}>
            <IconLogOut size={20} />
          </span>
          <span className={s.sheetText}>{t('menu.signOut')}</span>
        </button>
      </nav>
    </Sheet>
  );
}

/** Every region grant; picking one goes to the same section there when allowed, otherwise to its Overview. */
function RegionSheet({ open, onClose, segment }: { open: boolean; onClose: () => void; segment: string }) {
  const t = useT(coreCopy);
  const router = useRouter();
  const { locale } = useLocale();
  const roleLabel = useRoleLabel();
  const { access, regions } = useSession();
  const { regionId } = useRegion();
  const grants = access?.regionMemberships ?? [];

  function go(targetId: string, permissions: string[]) {
    onClose();
    if (targetId === regionId) return;
    const match = sectionFor(segment);
    const can = (p: string) => permissions.includes(p);
    const allowed = match && sectionVisible(match.tab ?? match.section, can);
    const path = allowed && segment ? `/${targetId}/${segment}` : `/${targetId}`;
    try {
      localStorage.setItem('liwa.admin.lastRegion', targetId);
    } catch {
      // Storage blocked: the picker just won't mark it.
    }
    router.push(path);
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('region.switchTitle')} description={t('region.switchHint')} variant="bottom" size="s">
      <div className={s.sheetList}>
        {grants.map((g) => {
          const region = regions.find((r) => r.id === g.regionId);
          const name = regionDisplayName(region, g.regionId, locale);
          const other = pickText(region?.name, locale === 'ar' ? 'en' : 'ar');
          const current = g.regionId === regionId;
          return (
            <button key={g.regionId} type="button" className={s.sheetRow} aria-current={current ? 'true' : undefined} onClick={() => go(g.regionId, g.permissions)}>
              <span className={s.sheetIcon}>
                <IconPin size={20} />
              </span>
              <span className={s.sheetText}>
                <span>{name}</span>
                <span className={s.sheetCaption}>
                  {roleLabel(g.role)}
                  {other.text && other.text !== name ? ` · ${other.text}` : ''}
                </span>
              </span>
              {current && (
                <span className={s.sheetCaption} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <IconCheck size={16} />
                  {t('region.current')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

function AccountButton({ onOpen }: { onOpen: () => void }) {
  const t = useT(coreCopy);
  const { me } = useSession();
  return (
    <button type="button" className={s.avatarButton} onClick={onOpen} aria-label={t('menu.openMenu')} aria-haspopup="dialog">
      <Avatar name={me?.displayName ?? ''} size={36} />
    </button>
  );
}

function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT(coreCopy);
  const { me, access, signOut } = useSession();
  const { role } = useRegion();
  const regionName = useRegionName();
  const roleLabel = useRoleLabel();
  const lang = useLanguageSwitch();
  const hasBusiness = (access?.businessMemberships.length ?? 0) > 0;
  return (
    <Sheet open={open} onClose={onClose} title={t('menu.title')} variant="bottom" size="s">
      <div className={s.sheetList}>
        <div className={s.userRow}>
          <Avatar name={me?.displayName ?? ''} size={40} />
          <span className={s.userText}>
            <span className={s.userName}>{me?.displayName}</span>
            <span className={s.userRole}>{t('menu.roleIn', { role: roleLabel(role), region: regionName })}</span>
          </span>
          <span style={{ marginInlineStart: 'auto' }}>
            <DemoBadge />
          </span>
        </div>
        <button type="button" className={s.sheetRow} onClick={lang.toggle} aria-label={lang.ariaLabel}>
          <span className={s.sheetIcon}>
            <IconGlobe size={20} />
          </span>
          <span className={s.sheetText}>
            <span className={s.sheetCaption}>{t('menu.language')}</span>
            <span lang={lang.other}>{lang.label}</span>
          </span>
        </button>
        <a className={s.sheetRow} href={appUrl('customer', '/')}>
          <span className={s.sheetIcon}>
            <IconExternal size={20} />
          </span>
          <span className={s.sheetText}>{t('menu.openVisitor')}</span>
        </a>
        <a className={s.sheetRow} href={appUrl('customer', '/demo')}>
          <span className={s.sheetIcon}>
            <IconUsers size={20} />
          </span>
          <span className={s.sheetText}>{t('menu.demoAccounts')}</span>
        </a>
        {hasBusiness && (
          <a className={s.sheetRow} href={appUrl('business', '/')}>
            <span className={s.sheetIcon}>
              <IconExternal size={20} />
            </span>
            <span className={s.sheetText}>{t('menu.openBusiness')}</span>
          </a>
        )}
        <button type="button" className={`${s.sheetRow} ${s.danger}`} onClick={() => void signOut()}>
          <span className={s.sheetIcon}>
            <IconLogOut size={20} />
          </span>
          <span className={s.sheetText}>
            <span>{t('menu.signOut')}</span>
            <span className={s.sheetCaption}>{t('menu.signOutHint')}</span>
          </span>
        </button>
      </div>
    </Sheet>
  );
}
