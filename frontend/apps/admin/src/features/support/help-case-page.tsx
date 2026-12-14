'use client';

// /admin/[regionId]/moderation/help/[caseId] (admin-ops §3.10): the full request (reading it is audited), what it is
// about, the resolution and the history. With region.support.manage the buttons follow the API transitions; every
// change sends If-Match with the version from the last ETag (412 → reload with a notice).
import { useState } from 'react';
import type { AuditEvent, SupportCase } from '@liwa/api-client';
import { pickText, useDescribeError, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, Card, ConfirmSheet, ErrorState, LoadingArea, Notice, PageHeader, Sheet, SkeletonRows, StatusChip } from '@liwa/ui';
import { IconInfo } from '@liwa/ui/icons';
import { adminPath, api, isApiError, isNotFound } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { useRegion, useRegionName } from '@/core/region';
import { refreshNavCounts } from '@/core/shell/nav-counts';
import { useSession } from '@/core/session';
import u from '@/core/ui/admin.module.css';
import { NotInRegion, useReferenceToast } from '@/core/ui/bits';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { useQuery } from '@/core/use-query';
import { HistoryList, useAuditFor } from '@/features/activity';
import { knownBusinessName } from '@/features/businesses';
import { supportCopy } from './copy';

type Status = SupportCase['status'];
interface Loaded {
  c: SupportCase;
  version: number | undefined;
}

export function HelpCasePage({ caseId }: { caseId: string }) {
  const t = useT(supportCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const [notice, setNotice] = useState<string | null>(null);
  const q = useQuery<Loaded>(`help-case:${regionId}:${caseId}`, async (signal) => {
    const res = await api.requestMeta<{ data: SupportCase }>('GET', `/support-cases/${encodeURIComponent(caseId)}`, { signal });
    return { c: res.body.data, version: res.etag };
  });
  const back = <BackLink href={`/${regionId}/moderation?tab=help`}>{t('back')}</BackLink>;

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
          <NotInRegion backHref={`/${regionId}/moderation?tab=help`} backLabel={core('state.backTo', { section: t('back') })} />
        ) : (
          <>
            {back}
            <ErrorState error={q.error} onRetry={q.reload} />
          </>
        )}
      </div>
    );

  const { c } = q.data;
  return (
    <div className={u.page}>
      {back}
      <CaseHeader c={c} />
      <p className={`${u.small} ${u.muted}`}>{t('audited')}</p>
      {notice && (
        <Notice tone="pending" live>
          {notice}
        </Notice>
      )}
      <div className={u.split}>
        <div className={u.stackLoose}>
          <Card pad as="section">
            <div className={u.stack}>
              <h2 className={u.h3}>{t('request')}</h2>
              <p className={u.preWrap} dir="auto">
                {c.description}
              </p>
            </div>
          </Card>
          <SubjectCard c={c} />
          {c.resolution && (
            <Card pad as="section">
              <div className={u.stack}>
                <h2 className={u.h3}>{t('resolution')}</h2>
                <p className={u.quote} dir="auto">
                  {c.resolution}
                </p>
              </div>
            </Card>
          )}
          <CaseHistory caseId={c.id} />
          <Notice tone="neutral" icon={<IconInfo size={18} />}>
            {t('note')}
          </Notice>
        </div>
        <div className={`${u.stackLoose} ${u.sticky}`}>
          <CaseActions
            loaded={q.data}
            onSaved={(next) => {
              setNotice(null);
              q.setData(() => next);
            }}
            onStale={() => {
              setNotice(t('errors.stale'));
              q.reload();
            }}
          />
        </div>
      </div>
    </div>
  );
}

function CaseHeader({ c }: { c: SupportCase }) {
  const label = useDomainLabel();
  return (
    <PageHeader title={label('helpKind', c.kind)} badges={<StatusChip family="SupportCase" value={c.status} label={label('helpStatus', c.status)} />} />
  );
}

function SubjectCard({ c }: { c: SupportCase }) {
  const t = useT(supportCopy);
  const { locale } = useLocale();
  const name = knownBusinessName(c.businessId);
  if (!c.orderId && !c.businessId) return null;
  return (
    <Card pad as="section">
      <dl className={u.facts}>
        {c.orderId && (
          <div className={u.fact}>
            <dt>{t('about')}</dt>
            <dd>
              <bdi>{t('order', { suffix: c.orderId.slice(-6) })}</bdi>
            </dd>
          </div>
        )}
        {c.businessId && (
          <div className={u.fact}>
            <dt>{t('businessLabel')}</dt>
            <dd>{name ? pickText(name, locale).text : t('business', { suffix: c.businessId.slice(-6) })}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function CaseHistory({ caseId }: { caseId: string }) {
  const t = useT(supportCopy);
  const { can } = useRegion();
  const audit = useAuditFor(`help:${caseId}`, (e: AuditEvent) => e.resourceId === caseId);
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

type Intent = { kind: 'status'; to: Status } | { kind: 'assign' } | { kind: 'resolve' } | { kind: 'close' } | { kind: 'closeResolved' };

function CaseActions({ loaded, onSaved, onStale }: { loaded: Loaded; onSaved: (next: Loaded) => void; onStale: () => void }) {
  const t = useT(supportCopy);
  const label = useDomainLabel();
  const regionName = useRegionName();
  const { regionId, can } = useRegion();
  const { me } = useSession();
  const toastRef = useReferenceToast();
  const describeGeneric = useDescribeError();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'resolve' | 'close' | 'closeResolved' | null>(null);
  const [more, setMore] = useState(false);
  const { c, version } = loaded;

  if (!can('region.support.manage'))
    return (
      <Card pad as="section">
        <p className={`${u.small} ${u.muted}`}>{t('readOnly')}</p>
      </Card>
    );
  if (c.status === 'CLOSED')
    return (
      <Card pad as="section">
        <p className={`${u.small} ${u.muted}`}>{t('closedNote')}</p>
      </Card>
    );

  function describe(err: unknown, to: Status): string | null {
    if (!isApiError(err)) return null;
    if (err.code === 'INVALID_STATE_TRANSITION') return t('errors.transition', { from: label('helpStatus', c.status), to: label('helpStatus', to) });
    if (err.code === 'CONFLICT_OF_INTEREST') return t('errors.party');
    if (err.code === 'INVALID_ASSIGNEE' || err.code === 'ASSIGNEE_CONFLICT_OF_INTEREST') return t('errors.assignee');
    if (err.code === 'VALIDATION_ERROR' && err.fieldErrors?.resolution) return t('errors.resolution');
    if (isNotFound(err)) return t('errors.notInRegion', { region: regionName });
    return null;
  }

  async function patch(body: { status: Status; assignedTo?: string; resolution?: string }, outcome: string) {
    const res = await api.requestMeta<{ data: SupportCase }>('PATCH', adminPath(regionId, `support-cases/${encodeURIComponent(c.id)}`), {
      body,
      ifMatch: version,
    });
    toastRef(outcome, res.requestId);
    refreshNavCounts();
    onSaved({ c: res.body.data, version: res.etag ?? version });
  }

  async function run(intent: Intent) {
    setError(null);
    setMore(false);
    const to: Status = intent.kind === 'status' ? intent.to : intent.kind === 'assign' ? c.status : 'IN_PROGRESS';
    setBusy(intent.kind === 'status' ? intent.to : intent.kind);
    try {
      if (intent.kind === 'assign') await patch({ status: c.status, assignedTo: me?.id }, t('done.assigned'));
      else if (intent.kind === 'status') await patch({ status: intent.to }, intent.to === 'IN_PROGRESS' && c.status === 'RESOLVED' ? t('done.reopened') : t(`done.${intent.to}` as 'done.WAITING'));
    } catch (err) {
      if (isApiError(err) && err.status === 412) onStale();
      else setError(describe(err, to) ?? describeGeneric(err)?.title ?? null);
    } finally {
      setBusy(null);
    }
  }

  const resolved = c.status === 'RESOLVED';
  const secondary: Array<{ key: string; label: string; intent: Intent }> = resolved
    ? [{ key: 'IN_PROGRESS', label: t('reopen'), intent: { kind: 'status', to: 'IN_PROGRESS' } }]
    : [
        ...(c.status !== 'IN_PROGRESS' ? [{ key: 'IN_PROGRESS', label: t('start'), intent: { kind: 'status', to: 'IN_PROGRESS' } as Intent }] : []),
        ...(c.status !== 'WAITING' ? [{ key: 'WAITING', label: t('waiting'), intent: { kind: 'status', to: 'WAITING' } as Intent }] : []),
        { key: 'assign', label: t('assignMe'), intent: { kind: 'assign' } },
      ];

  const primary = resolved ? (
    <Button variant="primary" block onClick={() => setDialog('closeResolved')}>
      {t('close')}
    </Button>
  ) : (
    <Button variant="primary" block onClick={() => setDialog('resolve')}>
      {t('resolve')}
    </Button>
  );
  const others = (
    <>
      {secondary.map((a) => (
        <Button key={a.key} variant="secondary" block loading={busy === a.key || (a.key === 'assign' && busy === 'assign')} disabled={busy !== null} onClick={() => void run(a.intent)}>
          {a.label}
        </Button>
      ))}
      {!resolved && (
        <Button variant="ghost" block disabled={busy !== null} onClick={() => setDialog('close')}>
          {t('close')}
        </Button>
      )}
    </>
  );

  const resolutionDialog = (kind: 'resolve' | 'close') => (
    <ReasonDialog
      open={dialog === kind}
      onClose={() => setDialog(null)}
      title={kind === 'resolve' ? t('resolveTitle') : t('closeTitle')}
      consequence={kind === 'resolve' ? t('resolveBody') : t('closeBody')}
      confirmLabel={kind === 'resolve' ? t('resolve') : t('close')}
      label={t('resolutionLabel')}
      hint={t('resolutionHint')}
      max={4000}
      templates={[t('templates.r1'), t('templates.r2')]}
      describeError={(err) => describe(err, kind === 'resolve' ? 'RESOLVED' : 'CLOSED')}
      onSubmit={async (resolution) => {
        try {
          await patch({ status: kind === 'resolve' ? 'RESOLVED' : 'CLOSED', resolution }, kind === 'resolve' ? t('done.RESOLVED') : t('done.CLOSED'));
          setDialog(null);
        } catch (err) {
          if (isApiError(err) && err.status === 412) {
            setDialog(null);
            onStale();
            return;
          }
          throw err;
        }
      }}
    />
  );

  return (
    <>
      <Card pad as="section">
        <div className={u.stack}>
          <h2 className={u.h3}>{t('actions')}</h2>
          {error && (
            <p role="alert" className={u.small} style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}
          <div className={u.desktopOnly}>
            <div className={u.stack}>
              {primary}
              {others}
            </div>
          </div>
        </div>
      </Card>
      <div className={u.actionBar} data-action-bar>
        {primary}
        <Button variant="secondary" onClick={() => setMore(true)}>
          {t('moreActions')}
        </Button>
      </div>
      <Sheet open={more} onClose={() => setMore(false)} title={t('moreActions')} variant="bottom" size="s">
        <div className={u.stack}>{others}</div>
      </Sheet>
      {resolutionDialog('resolve')}
      {resolutionDialog('close')}
      <ConfirmSheet
        open={dialog === 'closeResolved'}
        onClose={() => setDialog(null)}
        title={t('closeTitle')}
        body={t('closeKeep')}
        confirmLabel={t('close')}
        onConfirm={async () => {
          try {
            await patch({ status: 'CLOSED' }, t('done.CLOSED'));
            setDialog(null);
          } catch (err) {
            setDialog(null);
            if (isApiError(err) && err.status === 412) onStale();
            else setError(describe(err, 'CLOSED') ?? describeGeneric(err)?.title ?? null);
          }
        }}
      />
    </>
  );
}
