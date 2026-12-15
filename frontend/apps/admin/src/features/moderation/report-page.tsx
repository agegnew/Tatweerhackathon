'use client';

// /admin/[regionId]/moderation/[reportId] (admin-ops §3.9): the content as it looked when reported, why, the rules,
// the history and the decision. Offered actions follow the API state machine; "hidden" = decision starts with "HIDE:".
// Hiding a review needs a named content rule (never "negative"). A reported business is handled by suspension.
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import type { AuditEvent, MediaAsset, ModerationReport } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { BackLink, Button, Card, ErrorState, LoadingArea, Notice, PageHeader, SkeletonRows, StatusChip } from '@liwa/ui';
import { IconExternal, IconInfo } from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { adminPath, api, isApiError, isNotFound, isReplay } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { useRegion, useRegionName } from '@/core/region';
import { refreshNavCounts } from '@/core/shell/nav-counts';
import u from '@/core/ui/admin.module.css';
import { AgeText, NotInRegion, useReferenceToast } from '@/core/ui/bits';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { useQuery } from '@/core/use-query';
import { HistoryList, useAuditFor } from '@/features/activity';
import { BusinessStatusDialog } from '@/features/businesses';
import { moderationCopy } from './copy';

type Action = 'HIDE' | 'RESTORE' | 'DISMISS';
const GROUNDS = ['personal', 'hate', 'spam', 'offTopic', 'other'] as const;
type Ground = (typeof GROUNDS)[number];

/** Actions the API accepts from this state (moderation.service nextReportStatus). */
function offered(r: ModerationReport): Action[] {
  const hidden = (r.decision ?? '').startsWith('HIDE:');
  switch (r.status) {
    case 'OPEN':
      return ['DISMISS', 'HIDE'];
    case 'APPEALED':
      return hidden ? ['RESTORE'] : ['DISMISS', 'HIDE'];
    case 'ACTIONED':
      return hidden ? ['RESTORE'] : [];
    case 'DISMISSED':
    case 'REVIEWED':
      return ['HIDE'];
    default:
      return [];
  }
}

/** Visitor-app page of the reported content (plain <a>; REVIEW has no link because the DTO lacks its business). */
function livePath(r: ModerationReport): string | null {
  switch (r.resourceType) {
    case 'BUSINESS':
      return `/businesses/${r.resourceId}`;
    case 'EVENT':
      return `/events/${r.resourceId}`;
    case 'POST':
      return `/feed?post=${r.resourceId}`;
    default:
      return null;
  }
}

export function ReportPage({ reportId }: { reportId: string }) {
  const t = useT(moderationCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const q = useQuery<ModerationReport>(`report:${regionId}:${reportId}`, async (signal) => {
    const res = await api.get<{ data: ModerationReport }>(adminPath(regionId, `moderation/${encodeURIComponent(reportId)}`), { signal });
    return res.data;
  });
  const back = <BackLink href={`/${regionId}/moderation?tab=reports`}>{t('back')}</BackLink>;

  if (q.loading)
    return (
      <div className={u.page}>
        {back}
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={140} />} />
      </div>
    );
  if (!q.data)
    return (
      <div className={u.page}>
        {isNotFound(q.error) ? (
          <NotInRegion backHref={`/${regionId}/moderation?tab=reports`} backLabel={core('state.backTo', { section: t('back') })} />
        ) : (
          <>
            {back}
            <ErrorState error={q.error} onRetry={q.reload} />
          </>
        )}
      </div>
    );

  const r = q.data;
  return (
    <div className={u.page}>
      {back}
      <ReportHeader r={r} />
      <div className={u.split}>
        <div className={u.stackLoose}>
          <SnapshotCard r={r} />
          <Card pad as="section">
            <div className={u.stack}>
              <h2 className={u.h3}>{t('why')}</h2>
              <p className={u.quote} dir="auto">
                {r.reason}
              </p>
            </div>
          </Card>
          <Notice tone="info" icon={<IconInfo size={18} />} title={t('rulesTitle')}>
            {r.resourceType === 'REVIEW' ? t('rules.REVIEW') : t('rules.other')}
          </Notice>
          <ReportHistory reportId={r.id} />
        </div>
        <div className={`${u.stackLoose} ${u.sticky}`}>
          <DecisionCard r={r} onChanged={q.reload} />
        </div>
      </div>
    </div>
  );
}

function ReportHeader({ r }: { r: ModerationReport }) {
  const t = useT(moderationCopy);
  const label = useDomainLabel();
  return (
    <PageHeader
      title={t('titleOf', { type: label('reportType', r.resourceType).toLowerCase() })}
      badges={
        <>
          <StatusChip family="ModerationReport" value={r.status} label={label('reportStatus', r.status)} />
          <span className={`${u.small} ${u.muted}`}>
            <AgeText value={r.createdAt} />
          </span>
        </>
      }
    />
  );
}

function SnapshotCard({ r }: { r: ModerationReport }) {
  const t = useT(moderationCopy);
  const snap = r.contentSnapshot;
  const path = livePath(r);
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <div className={u.cardTitle}>
          <h2 className={u.h3}>{t('snapshot')}</h2>
        </div>
        {!snap || (!snap.title && !snap.text && !snap.mediaIds?.length) ? (
          <p className={`${u.small} ${u.muted}`}>{t('noSnapshot')}</p>
        ) : (
          <>
            {snap.title && (
              <strong dir="auto" className={u.preWrap}>
                {snap.title}
              </strong>
            )}
            {snap.text && (
              <p className={u.quote} dir="auto">
                {snap.text}
              </p>
            )}
            {snap.mediaIds && snap.mediaIds.length > 0 && <SnapshotMedia ids={snap.mediaIds} />}
          </>
        )}
        {path ? (
          <a className={u.linkButton} href={appUrl('customer', path)} target="_blank" rel="noreferrer">
            {t('livePage')} <IconExternal size={16} />
          </a>
        ) : r.resourceType === 'REVIEW' ? (
          <p className={`${u.small} ${u.muted}`}>{t('reviewLocation')}</p>
        ) : null}
      </div>
    </Card>
  );
}

function SnapshotMedia({ ids }: { ids: string[] }) {
  const t = useT(moderationCopy);
  const q = useQuery<Array<MediaAsset | null>>(`snap-media:${ids.join(',')}`, (signal) =>
    Promise.all(ids.map((id) => api.get<{ data: MediaAsset }>(`/media/${encodeURIComponent(id)}`, { signal }).then((r) => r.data, () => null))),
  );
  if (q.loading) return <SkeletonRows count={1} height={120} />;
  return (
    <div className={u.inline} style={{ alignItems: 'flex-start' }}>
      {(q.data ?? []).map((m, i) =>
        m?.publicUrl && m.kind === 'IMAGE' ? (
          // eslint-disable-next-line @next/next/no-img-element -- API media URL, shown as-is for review
          <img key={m.id} src={m.publicUrl} alt={t('photo', { n: i + 1 })} style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 14 }} />
        ) : (
          <span key={ids[i]} className={`${u.small} ${u.muted}`}>
            {t('photoChecking')}
          </span>
        ),
      )}
    </div>
  );
}

function ReportHistory({ reportId }: { reportId: string }) {
  const t = useT(moderationCopy);
  const { can } = useRegion();
  const audit = useAuditFor(`report:${reportId}`, (e: AuditEvent) => e.resourceId === reportId);
  if (!can('region.audit.read')) return null;
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('history')}</h2>
        <HistoryList entries={audit.data} loading={audit.loading} error={audit.error} onRetry={audit.reload} />
      </div>
    </Card>
  );
}

function DecisionCard({ r, onChanged }: { r: ModerationReport; onChanged: () => void }) {
  const t = useT(moderationCopy);
  const label = useDomainLabel();
  const router = useRouter();
  const regionName = useRegionName();
  const { regionId, can } = useRegion();
  const toastRef = useReferenceToast();
  const [action, setAction] = useState<Action | null>(null);
  const [ground, setGround] = useState<Ground | null>(null);
  const [suspend, setSuspend] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const type = label('reportType', r.resourceType).toLowerCase();
  const actions = offered(r);
  const canHide = r.resourceType === 'REVIEW' || r.resourceType === 'POST' || r.resourceType === 'EVENT';

  function describe(err: unknown): string | null {
    if (!isApiError(err)) return null;
    if (err.code === 'CONFLICT_OF_INTEREST') return t('errors.conflict');
    if (err.code === 'INVALID_STATE_TRANSITION') return t('errors.changed');
    if (isNotFound(err)) return t('errors.notInRegion', { region: regionName });
    return null;
  }

  async function decide(a: Action, reason: string, key: string) {
    try {
      const res = await api.requestMeta<{ data: { accepted: true; reference?: string } }>('POST', adminPath(regionId, `moderation/${encodeURIComponent(r.id)}/decision`), {
        body: { action: a, reason },
        idempotencyKey: key,
      });
      toastRef(a === 'HIDE' ? t('hidden') : a === 'RESTORE' ? t('restored') : t('kept'), res.body.data.reference ?? res.requestId, isReplay(res));
      refreshNavCounts();
      setAction(null);
      router.push(`/${regionId}/moderation?tab=reports`);
    } catch (err) {
      if (isApiError(err) && err.code === 'INVALID_STATE_TRANSITION') {
        setAction(null);
        setNotice(t('errors.changed'));
        onChanged();
        return;
      }
      throw err;
    }
  }

  const buttons: ReactNode[] = [];
  for (const a of actions) {
    if (a === 'DISMISS')
      buttons.push(
        <Button key={a} variant="secondary" block onClick={() => setAction('DISMISS')}>
          {t('keep')}
        </Button>,
      );
    if (a === 'RESTORE')
      buttons.push(
        <Button key={a} variant="primary" block onClick={() => setAction('RESTORE')}>
          {t('restore')}
        </Button>,
      );
    if (a === 'HIDE' && canHide)
      buttons.push(
        <Button key={a} variant="danger" block onClick={() => {
            setGround(null);
            setAction('HIDE');
          }}>
          {t('hide')}
        </Button>,
      );
  }

  const productNote = actions.includes('HIDE') && r.resourceType === 'PRODUCT' ? <p className={`${u.small} ${u.muted}`}>{t('productHide')}</p> : null;
  const businessBlock =
    actions.includes('HIDE') && r.resourceType === 'BUSINESS' ? (
      can('region.businesses.suspend') ? (
        <Button variant="danger" block onClick={() => setSuspend(true)}>
          {t('businessSuspend')}
        </Button>
      ) : (
        <p className={`${u.small} ${u.muted}`}>{t('businessNoSuspend')}</p>
      )
    ) : null;

  const templates =
    action === 'DISMISS' ? [t('templates.keep1'), t('templates.keep2')] : action === 'HIDE' ? [t('templates.hide1'), t('templates.hide2'), t('templates.hide3')] : action === 'RESTORE' ? [t('templates.restore1')] : [];
  const reviewHide = action === 'HIDE' && r.resourceType === 'REVIEW';

  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('decision')}</h2>
        {r.decision && <p className={`${u.small} ${u.muted}`} dir="auto">{t('currentDecision', { decision: r.decision })}</p>}
        {notice && (
          <Notice tone="pending" live>
            {notice}
          </Notice>
        )}
        {buttons.length === 0 && !productNote && !businessBlock ? <p className={`${u.small} ${u.muted}`}>{t('noActions')}</p> : null}
        <div className={`${u.stack} ${u.desktopOnly}`}>{buttons}</div>
        {businessBlock}
        {productNote}
        {/* Phones: the decision sits in the sticky bottom bar (rulings §5), not below the whole report. */}
        {buttons.length > 0 && (
          <div className={u.actionBar} data-action-bar>
            {buttons.slice(0, 2)}
          </div>
        )}
      </div>

      <ReasonDialog
        open={action !== null}
        onClose={() => setAction(null)}
        title={action === 'HIDE' ? t('hideTitle', { type }) : action === 'RESTORE' ? t('restoreTitle', { type }) : t('keepTitle', { type })}
        consequence={action === 'HIDE' ? t('hideBody') : action === 'RESTORE' ? t('restoreBody') : t('keepBody')}
        confirmLabel={action === 'HIDE' ? t('hide') : action === 'RESTORE' ? t('restore') : t('keep')}
        tone={action === 'HIDE' ? 'danger' : 'primary'}
        templates={reviewHide ? [] : templates}
        label={reviewHide ? t('details') : undefined}
        ready={!reviewHide || ground !== null}
        describeError={describe}
        onSubmit={(reason, key) => decide(action!, reviewHide && ground ? `${t(`grounds.${ground}`)}: ${reason}` : reason, key)}
      >
        {reviewHide && (
          <fieldset className={u.fieldset}>
            <legend className={u.legend}>{t('ground')}</legend>
            <div className={u.choiceList}>
              {GROUNDS.map((g) => (
                <label key={g} className={u.radioRow}>
                  <input type="radio" name="ground" value={g} checked={ground === g} onChange={() => setGround(g)} />
                  <span className={u.radioText}>{t(`grounds.${g}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </ReasonDialog>

      {r.resourceType === 'BUSINESS' && (
        <BusinessStatusDialog
          action={suspend ? 'suspend' : null}
          business={{ id: r.resourceId, name: r.contentSnapshot?.title ?? t('titleOf', { type }) }}
          onClose={() => setSuspend(false)}
          onDone={async (updated, reason) => {
            setSuspend(false);
            if (!updated) return;
            // Close the report as actioned with the suspension reason (G3: HIDE alone has no effect on a business).
            try {
              await api.post(adminPath(regionId, `moderation/${encodeURIComponent(r.id)}/decision`), { action: 'HIDE', reason: t('businessSuspendedReason', { reason }).slice(0, 2000) }, {
                idempotencyKey: `suspend-${r.id}-${updated.version}`,
              });
              refreshNavCounts();
            } catch {
              // The suspension stands; the report can still be closed by hand.
            }
            onChanged();
          }}
        />
      )}
    </Card>
  );
}
