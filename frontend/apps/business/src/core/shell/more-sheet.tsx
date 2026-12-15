'use client';

// Phone "More" tab: every section the member can open that is not already in the tab bar (same groups as the
// desktop side nav), then Switch business and the account rows.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sheet } from '@liwa/ui';
import { IconChevronRight, IconStore, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { useBusiness } from '../business';
import { useCoreT } from '../labels';
import { NAV_GROUPS, sectionForPath, sectionHref, tabBarSections, visibleSections } from '../permissions';
import { AccountRows } from './account-rows';
import { SectionIcon } from './nav-icons';
import s from './shell.module.css';

export function MoreSheet({ open, onClose, onSwitch }: { open: boolean; onClose: () => void; onSwitch: () => void }) {
  const t = useCoreT();
  const pathname = usePathname();
  const { businessId, permissions } = useBusiness();
  const inTabs = new Set(tabBarSections(permissions));
  const sections = visibleSections(permissions).filter((d) => !inTabs.has(d.id));
  const current = sectionForPath(pathname, businessId)?.id;

  return (
    <Sheet open={open} onClose={onClose} title={t('shell.moreTitle')} variant="bottom" size="m">
      {NAV_GROUPS.map((g) => {
        const items = sections.filter((d) => d.group === g);
        if (items.length === 0) return null;
        return (
          <div key={g} className={s.sheetGroup}>
            <h3 className={s.sheetGroupLabel}>{t(`navGroup.${g}`)}</h3>
            <div className={s.rows}>
              {items.map((d) => (
                <Link
                  key={d.id}
                  href={sectionHref(businessId, d.id)}
                  className={s.row}
                  aria-current={current === d.id ? 'page' : undefined}
                  onClick={onClose}
                >
                  <span className={s.rowIcon}>
                    <SectionIcon id={d.id} size={20} />
                  </span>
                  <span className={s.rowText}>
                    <span className={s.rowTitle}>{t(`nav.${d.id}`)}</span>
                  </span>
                  <IconChevronRight size={18} className={`${s.rowEnd} ${ICON_FLIP_RTL}`} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        );
      })}
      <div className={s.sheetGroup}>
        <h3 className={s.sheetGroupLabel}>{t('shell.account')}</h3>
        <div className={s.rows}>
          <button type="button" className={s.row} onClick={onSwitch}>
            <span className={s.rowIcon} aria-hidden="true">
              <IconStore size={20} />
            </span>
            <span className={s.rowText}>
              <span className={s.rowTitle}>{t('shell.switchBusiness')}</span>
            </span>
            <span />
          </button>
        </div>
      </div>
      <div className={s.sheetGroup}>
        <AccountRows onNavigate={onClose} />
      </div>
    </Sheet>
  );
}
