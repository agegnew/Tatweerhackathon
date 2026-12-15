'use client';

// The workspace chrome while the session or a business is still loading (rulings §5 and biz-core §2.4: a skeleton
// shell, never a spinner or a blank screen). Same top bar, side nav and tab bar frames as the real shell, with
// placeholders where business data goes. No business data is shown before the membership check passed: the name is
// only the one already read for the switcher (the member's own businesses), the tabs only come from the member's
// own permissions.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark, DemoBadge, LoadingArea, Skeleton } from '@liwa/ui';
import { IconGrid } from '@liwa/ui/icons';
import { useCoreT } from '../labels';
import { sectionForPath, sectionHref, type SectionId } from '../permissions';
import { SectionIcon } from './nav-icons';
import p from '../page.module.css';
import s from './shell.module.css';

export interface ShellSkeletonProps {
  /** Known once the membership is checked: the tabs become real links. */
  businessId?: string;
  /** Business name already known (switching from the switcher); a placeholder otherwise. */
  name?: string;
  nameLang?: string;
  /** Tab bar sections of the member (without More). Unknown → placeholder tabs. */
  tabs?: readonly SectionId[];
  /** Read by screen readers ("Checking your access…"). */
  label: string;
}

export function ShellSkeleton({ businessId, name, nameLang, tabs, label }: ShellSkeletonProps) {
  const t = useCoreT();
  const pathname = usePathname();
  const section = businessId ? sectionForPath(pathname, businessId) : null;
  const tabCurrent = section && tabs?.includes(section.id) ? section.id : section ? 'more' : null;

  const nameBlock = name ? (
    <>
      <span className={s.switcherName} lang={nameLang}>
        {name}
      </span>
      <Skeleton width="45%" height={10} radius={6} className={s.switcherCaptionSkeleton} />
    </>
  ) : (
    <>
      <Skeleton width="60%" height={14} radius={6} />
      <Skeleton width="38%" height={10} radius={6} className={s.switcherCaptionSkeleton} />
    </>
  );

  return (
    <div className={s.app}>
      <aside className={s.side} aria-hidden="true">
        <div className={s.sideBrand}>
          <BrandMark app="business" />
          <DemoBadge />
        </div>
        <div className={s.contextCard}>
          <span className={s.skeletonLines}>{nameBlock}</span>
        </div>
        <div className={s.navList}>
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className={s.navSkeleton}>
              <Skeleton width={20} height={20} radius={6} />
              <Skeleton width={`${48 + ((i * 17) % 30)}%`} height={12} radius={6} />
            </span>
          ))}
        </div>
      </aside>

      <div className={s.column}>
        <header className={s.topbar}>
          <span className={s.markTile} aria-hidden="true">
            <span className={s.markGlyph} lang="ar">
              ل
            </span>
          </span>
          <div className={`${s.switcher} ${s.switcherStatic}`} aria-hidden="true">
            <span className={s.skeletonLines}>{nameBlock}</span>
          </div>
          <div className={s.topActions} aria-hidden="true">
            <DemoBadge className={s.topDemo} />
            <span className={s.avatarButton}>
              <Skeleton width={36} height={36} radius={999} />
            </span>
          </div>
        </header>

        <main id="main" tabIndex={-1} className={s.main}>
          <LoadingArea
            loading
            label={label}
            fallback={
              <div className={p.list}>
                <div className={p.stackTight}>
                  <Skeleton width="55%" height={30} radius={10} />
                  <Skeleton width="35%" height={14} radius={8} />
                </div>
                <div className={p.skeletonCard}>
                  <Skeleton width="40%" height={18} radius={8} />
                  <Skeleton height={14} radius={8} />
                  <Skeleton width="70%" height={14} radius={8} />
                </div>
                <div className={p.skeletonCard}>
                  <Skeleton width="30%" height={18} radius={8} />
                  <Skeleton height={64} radius={14} />
                </div>
                <div className={p.skeletonCard}>
                  <Skeleton width="50%" height={18} radius={8} />
                  <Skeleton height={14} radius={8} />
                </div>
              </div>
            }
          />
        </main>
      </div>

      <nav className={s.tabbar} {...(businessId && tabs ? { 'aria-label': t('nav.main') } : { 'aria-hidden': true })}>
        {businessId && tabs ? (
          <>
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
            <span className={s.tab} aria-hidden="true" data-current={tabCurrent === 'more' ? '' : undefined}>
              <span className={s.tabIcon}>
                <IconGrid size={22} aria-hidden="true" />
              </span>
              <span className={s.tabLabel}>{t('nav.more')}</span>
            </span>
          </>
        ) : (
          Array.from({ length: 5 }, (_, i) => (
            <span key={i} className={s.tab} aria-hidden="true">
              <span className={s.tabIcon}>
                <Skeleton width={24} height={24} radius={8} />
              </span>
              <Skeleton width={36} height={8} radius={4} />
            </span>
          ))
        )}
      </nav>
    </div>
  );
}
