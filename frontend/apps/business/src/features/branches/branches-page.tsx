'use client';

// /business/[businessId]/branches (biz-core §3.7, FE-009): the locations in the member's scope (the API already
// limits the list), with today's hours, dates and visibility; the editor opens as a sheet via ?edit=<id>|new.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Branch } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Badge, Button, ButtonLink, EmptyState, Notice, PageHeader, StatusChip, type Tone } from '@liwa/ui';
import { IconExternal, IconPin, IconPlus } from '@liwa/ui/icons';
import { weekdayIn } from '@liwa/utils';
import { useNow } from '@liwa/utils/hooks';
import { useBusiness } from '@/core/business';
import { useCoreT } from '@/core/labels';
import { regionTimezone, useRegions } from '@/core/regions';
import p from '@/core/page.module.css';
import { BranchEditor } from './branch-editor';
import { branchesCopy } from './copy';
import b from './branches.module.css';

const VISIBILITY_TONE: Record<Branch['status'], Tone> = { ACTIVE: 'success', HIDDEN: 'neutral', CLOSED: 'ended' };

export function BranchesPage() {
  const t = useT(branchesCopy);
  const tc = useCoreT();
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const biz = useBusiness();
  const { businessId, branches, can, allBranches, status, isVerified, regionId } = biz;
  const regions = useRegions();
  const timezone = regionTimezone(regions.data, regionId);
  const now = useNow();

  const canWrite = can('branches.write') && status !== 'ARCHIVED';
  const canAdd = canWrite && allBranches;
  const edit = params.get('edit');
  const editing = edit === 'new' ? (canAdd ? 'new' : null) : edit ? (branches.find((x) => x.id === edit) ?? null) : null;

  const open = (id: string) => router.replace(`${pathname}?edit=${encodeURIComponent(id)}`, { scroll: false });
  const close = () => router.replace(pathname, { scroll: false });

  const sorted = [...branches].sort((x, y) => (x.status === y.status ? x.name.localeCompare(y.name) : x.status === 'ACTIVE' ? -1 : y.status === 'ACTIVE' ? 1 : 0));

  return (
    <div className={p.list}>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          canAdd ? (
            <Button variant="primary" iconStart={<IconPlus size={18} />} onClick={() => open('new')}>
              {t('add')}
            </Button>
          ) : undefined
        }
      />
      {status === 'ARCHIVED' && <Notice tone="danger">{t('readOnlyArchived')}</Notice>}
      {!allBranches && <p className={`${p.small} ${p.muted}`}>{t('scopeNote')}</p>}

      {sorted.length === 0 ? (
        <EmptyState
          icon={<IconPin size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            canAdd ? (
              <Button variant="primary" iconStart={<IconPlus size={18} />} onClick={() => open('new')}>
                {t('add')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className={b.cards}>
          {sorted.map((branch) => {
            const weekday = now === null ? null : weekdayIn(branch.timezone || timezone, now);
            const todayAll = branch.hours
              .filter((h) => h.weekday === weekday)
              .sort((x, y) => x.opensLocal.localeCompare(y.opensLocal));
            const ended = branch.validUntil && now !== null && Date.parse(branch.validUntil) < now;
            const notYet = branch.validFrom && now !== null && Date.parse(branch.validFrom) > now;
            const openNow = (branch as Branch & { isOpenNow?: boolean }).isOpenNow;
            return (
              <li key={branch.id} className={b.card}>
                <div className={p.rowBetween}>
                  <h2 className={p.cardTitle} dir="auto">
                    {branch.name}
                  </h2>
                  <Badge tone="outline">{tc(`branchKind.${branch.kind}`)}</Badge>
                </div>
                {openNow !== undefined && weekday !== null && branch.status === 'ACTIVE' && (
                  <p className={b.openLine}>
                    <span className={openNow ? b.dotOpen : b.dotClosed} aria-hidden="true" />
                    {openNow ? t('openNow') : t('closedNow')}
                    {' · '}
                    {todayAll.length > 0
                      ? t('today', { hours: todayAll.map((h) => `${fmt.wallTime(h.opensLocal)}–${fmt.wallTime(h.closesLocal)}`).join(', ') })
                      : t('closedToday')}
                  </p>
                )}
                <p className={`${p.muted} ${p.small}`} dir="auto">
                  {branch.publicAddress}
                </p>
                {ended ? (
                  <p className={`${p.small} ${p.danger}`}>{t('ended')}</p>
                ) : notYet ? (
                  <p className={`${p.small} ${p.muted}`}>{t('startsOn', { date: fmt.date(branch.validFrom, 'short') })}</p>
                ) : branch.validFrom && branch.validUntil ? (
                  <p className={`${p.small} ${p.muted}`}>{t('dates', { from: fmt.date(branch.validFrom), to: fmt.date(branch.validUntil) })}</p>
                ) : null}
                <div className={p.rowBetween}>
                  <StatusChip tone={VISIBILITY_TONE[branch.status]} label={tc(`branchStatus.${branch.status}`)} size="s" />
                  <div className={p.actions}>
                    {isVerified && branch.status === 'ACTIVE' && (
                      <ButtonLink href={`/businesses/${businessId}`} external variant="ghost" size="s" iconEnd={<IconExternal size={14} />}>
                        {t('publicPage')}
                      </ButtonLink>
                    )}
                    {canWrite && (
                      <Button variant="secondary" size="s" onClick={() => open(branch.id)} aria-label={t('editNamed', { name: branch.name })}>
                        {t('edit')}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing && <BranchEditor key={editing === 'new' ? 'new' : editing.id} branch={editing === 'new' ? null : editing} timezone={timezone} onClose={close} />}
    </div>
  );
}
