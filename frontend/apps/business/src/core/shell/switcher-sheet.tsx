'use client';

// Switch business (biz-core §2.7): every active membership with its name, role, status and scope; the current one is
// ticked. Choosing one opens the same top-level section there when allowed, else its Home (never a deep id).
// When the member works at more than one location, "Working at" picks the active branch (Sell and Orders use it).
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale } from '@liwa/i18n';
import { Badge, Select, Sheet, Skeleton, StatusChip } from '@liwa/ui';
import { IconCheck, IconPlus, IconStore } from '@liwa/ui/icons';
import { useBusiness } from '../business';
import { useBusinessNames } from '../business-names';
import { useCoreT } from '../labels';
import { canSeeSection, sectionForPath, sectionHref } from '../permissions';
import { useSession } from '../session';
import { useScopeLabel } from './scope';
import s from './shell.module.css';

export function SwitcherSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useCoreT();
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { access } = useSession();
  const biz = useBusiness();
  const scopeLabel = useScopeLabel();
  const memberships = access?.businessMemberships.filter((m) => m.status === 'ACTIVE') ?? [];
  const names = useBusinessNames(open ? memberships.map((m) => m.businessId) : []);
  const section = sectionForPath(pathname, biz.businessId);

  const choose = (businessId: string) => {
    onClose();
    if (businessId === biz.businessId) return;
    const target = memberships.find((m) => m.businessId === businessId);
    const keep = section && target && canSeeSection(target.permissions, section.id) ? section.id : 'home';
    router.push(sectionHref(businessId, keep));
  };

  const branchOptions = biz.branches.filter((b) => b.status !== 'CLOSED');

  return (
    <Sheet open={open} onClose={onClose} title={t('shell.chooseBusiness')} variant="bottom" size="m">
      <div className={s.rows}>
        {memberships.map((m) => {
          const b = m.businessId === biz.businessId ? biz.business : names.byId[m.businessId];
          const current = m.businessId === biz.businessId;
          const en = b?.name.en ?? '';
          const ar = b?.name.ar ?? '';
          return (
            <button key={m.id} type="button" className={s.row} aria-current={current ? 'true' : undefined} onClick={() => choose(m.businessId)}>
              <span className={s.rowIcon} aria-hidden="true">
                <IconStore size={20} />
              </span>
              <span className={s.rowText}>
                {b ? (
                  <>
                    <span className={s.rowTitle} lang={locale === 'ar' && ar ? 'ar' : 'en'}>
                      {locale === 'ar' && ar ? ar : en}
                    </span>
                    {ar && locale === 'en' && (
                      <span className={s.rowSub} lang="ar" dir="rtl">
                        {ar}
                      </span>
                    )}
                  </>
                ) : names.failed[m.businessId] ? (
                  <span className={s.rowTitle}>{t('shell.unnamedBusiness')}</span>
                ) : (
                  <Skeleton width="60%" height={16} />
                )}
                <span className={s.rowMeta}>
                  <Badge tone={m.role === 'OWNER' ? 'ink' : 'neutral'}>{t(`role.${m.role}`)}</Badge>
                  {b && <StatusChip family="Business" value={b.status} size="s" />}
                  <span className={s.rowSub}>{scopeLabel(m, current ? biz.branches : undefined)}</span>
                </span>
              </span>
              <span className={s.rowEnd}>{current ? <IconCheck size={20} className={s.tick} aria-label={t('shell.current')} /> : null}</span>
            </button>
          );
        })}
        <Link href="/start" className={s.row} onClick={onClose}>
          <span className={s.rowIcon} aria-hidden="true">
            <IconPlus size={20} />
          </span>
          <span className={s.rowText}>
            <span className={s.rowTitle}>{t('shell.registerAnother')}</span>
          </span>
          <span />
        </Link>
      </div>

      {branchOptions.length > 1 && (
        <div className={s.branchSelect}>
          <label className={s.sheetGroupLabel} htmlFor="working-at">
            {t('shell.workingAt')}
          </label>
          <Select
            id="working-at"
            value={biz.activeBranchId ?? ''}
            onChange={(e) => biz.setActiveBranchId(e.target.value)}
            options={branchOptions.map((b) => ({ value: b.id, label: b.name }))}
          />
          <p className={s.rowSub}>{t('shell.workingAtHint')}</p>
        </div>
      )}
    </Sheet>
  );
}
