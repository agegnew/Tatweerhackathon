'use client';

// /admin/[regionId]/verifications/[verificationId] (admin-ops §3.5): the business as submitted, private evidence
// (opened through a 5-minute link, never stored), the history, and the decision: Approve / Ask for changes / Reject,
// each with a required reason. After a decision the next waiting application opens, or the queue says "All caught up".
import { useRouter } from 'next/navigation';
import { useId, useState, type ReactNode } from 'react';
import type { AuditEvent, Business, MediaAsset, Verification } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, Card, ErrorState, LoadingArea, Notice, PageHeader, Sheet, SkeletonRows, StatusChip } from '@liwa/ui';
import { IconExternal, IconEye, IconInfo } from '@liwa/ui/icons';
import { adminPath, api, isApiError, isNotFound, isReplay } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import { refreshNavCounts } from '@/core/shell/nav-counts';
import u from '@/core/ui/admin.module.css';
import { NotInRegion, useReferenceToast } from '@/core/ui/bits';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { useQuery } from '@/core/use-query';
import { HistoryList, useAuditFor } from '@/features/activity';
import { rememberBusinesses } from '@/features/businesses';
import { verifyCopy } from './copy';

type Decision = 'APPROVED' | 'NEEDS_INFORMATION' | 'REJECTED';
const DECISIONS: Decision[] = ['APPROVED', 'NEEDS_INFORMATION', 'REJECTED'];
const TEMPLATE_KEYS: Record<Decision, string[]> = { APPROVED: ['t1', 't2'], NEEDS_INFORMATION: ['t1', 't2', 't3'], REJECTED: ['t1', 't2'] };

export function VerificationReviewPage({ verificationId }: { verificationId: string }) {
  const t = useT(verifyCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const [sheetOpen, setSheetOpen] = useState(false);
  const q = useQuery<Verification>(`verification:${regionId}:${verificationId}`, async (signal) => {
    const res = await api.get<{ data: Verification }>(adminPath(regionId, `verifications/${encodeURIComponent(verificationId)}`), { signal });
    rememberBusinesses([res.data.business]);
    return res.data;
  });

  const back = <BackLink href={`/${regionId}/verifications`}>{t('back')}</BackLink>;
  if (q.loading)
    return (
      <div className={u.page}>
        {back}
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={160} />} />
      </div>
    );
  if (!q.data)
    return (
      <div className={u.page}>
        {isNotFound(q.error) ? (
          <NotInRegion backHref={`/${regionId}/verifications`} backLabel={t('backToQueue')} />
        ) : (
          <>
            {back}
            <ErrorState error={q.error} onRetry={q.reload} />
          </>
        )}
      </div>
    );

  const v = q.data;
  const business = v.business;
  const open = v.status === 'SUBMITTED' && business?.status === 'PENDING_REVIEW';

  return (
    <div className={u.page}>
      {back}
      <ReviewHeader v={v} />
      <Notice tone="neutral" icon={<IconInfo size={18} />}>
        {t('cantChange')}
      </Notice>
      <div className={u.split}>
        <div className={u.stackLoose}>
          {business && <BusinessCard business={business} />}
          <EvidenceCard ids={v.evidenceMediaIds} />
          <ReviewHistory v={v} />
        </div>
        <div className={`${u.stackLoose} ${u.sticky}`}>
          {open ? (
            <div className={u.desktopOnly}>
              <DecisionPanel v={v} onDecided={q.reload} />
            </div>
          ) : (
            <DecidedCard v={v} />
          )}
        </div>
      </div>
      {open && (
        <>
          <div className={u.actionBar} data-action-bar>
            <Button variant="primary" onClick={() => setSheetOpen(true)}>
              {t('decide')}
            </Button>
          </div>
          <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={t('decision')} variant="bottom" size="l">
            <DecisionPanel v={v} onDecided={q.reload} bare />
          </Sheet>
        </>
      )}
    </div>
  );
}

function ReviewHeader({ v }: { v: Verification }) {
  const label = useDomainLabel();
  const { locale } = useLocale();
  const primary = pickText(v.business?.name, locale);
  const secondary = pickText(v.business?.name, locale === 'ar' ? 'en' : 'ar');
  return (
    <PageHeader
      title={<span lang={primary.lang}>{primary.text || v.businessId.slice(-6)}</span>}
      subtitle={secondary.text && secondary.text !== primary.text ? <span lang={secondary.lang}>{secondary.text}</span> : undefined}
      badges={<StatusChip family="Verification" value={v.status} label={label('verification', v.status)} />}
    />
  );
}

function BusinessCard({ business }: { business: Business }) {
  const t = useT(verifyCopy);
  const label = useDomainLabel();
  const { locale } = useLocale();
  const desc = pickText(business.description, locale);
  const contact = business.publicContact ?? {};
  const bits = [contact.phone, contact.email, contact.website].filter(Boolean) as string[];
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('business')}</h2>
        <dl className={u.facts}>
          <div className={u.fact}>
            <dt>{t('category')}</dt>
            <dd>{label('category', business.category)}</dd>
          </div>
          {desc.text && (
            <div className={u.fact}>
              <dt>{t('description')}</dt>
              <dd lang={desc.lang} className={u.preWrap}>
                {desc.text}
                {desc.fallback && <span className={`${u.caption} ${u.muted}`}> · {t('englishOnly')}</span>}
              </dd>
            </div>
          )}
          <div className={u.fact}>
            <dt>{t('contact')}</dt>
            <dd>
              {bits.length === 0
                ? t('noContact')
                : bits.map((c) => (
                    <bdi key={c} dir="ltr" style={{ display: 'block' }}>
                      {c}
                    </bdi>
                  ))}
            </dd>
          </div>
        </dl>
      </div>
    </Card>
  );
}

type EvidenceState = { id: string; asset: MediaAsset | null; missing: boolean };

function EvidenceCard({ ids }: { ids: string[] }) {
  const t = useT(verifyCopy);
  const q = useQuery<EvidenceState[]>(ids.length ? `evidence:${ids.join(',')}` : null, (signal) =>
    Promise.all(
      ids.map(async (id) => {
        try {
          const res = await api.get<{ data: MediaAsset }>(`/media/${encodeURIComponent(id)}`, { signal });
          return { id, asset: res.data, missing: false };
        } catch (err) {
          if (isNotFound(err)) return { id, asset: null, missing: true };
          throw err;
        }
      }),
    ),
  );
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('evidence')}</h2>
        {ids.length === 0 ? (
          <Notice tone="pending">{t('noEvidence')}</Notice>
        ) : q.loading ? (
          <SkeletonRows count={ids.length} height={56} />
        ) : !q.data ? (
          <ErrorState error={q.error} onRetry={q.reload} />
        ) : (
          <>
            <ul className={u.list}>
              {q.data.map((e, i) => (
                <EvidenceRow key={e.id} e={e} n={i + 1} />
              ))}
            </ul>
            <p className={`${u.small} ${u.muted}`}>{t('evidenceNote')}</p>
          </>
        )}
      </div>
    </Card>
  );
}

function EvidenceRow({ e, n }: { e: EvidenceState; n: number }) {
  const t = useT(verifyCopy);
  const [busy, setBusy] = useState(false);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = e.asset?.kind ?? 'DOCUMENT';
  const name = t('fileN', { kind: t(`kind.${kind}`), n });

  async function openFile() {
    setError(null);
    setFallbackUrl(null);
    // Open the tab synchronously (pop-up blockers), then point it at the short-lived link. The link is never stored.
    const w = window.open('', '_blank');
    if (w) w.opener = null;
    setBusy(true);
    try {
      const res = await api.get<{ data: { url: string; expiresAt: string } }>(`/media/${encodeURIComponent(e.id)}/private-link`);
      if (w) w.location.href = res.data.url;
      else setFallbackUrl(res.data.url);
    } catch (err) {
      w?.close();
      setError(isApiError(err) && err.code === 'MEDIA_NOT_AVAILABLE' ? t('notAvailable') : t('cantOpen'));
    } finally {
      setBusy(false);
    }
  }

  let status: ReactNode = null;
  let action: ReactNode = null;
  if (e.missing) status = <StatusChip tone="danger" label={t('missing')} size="s" />;
  else if (e.asset?.status === 'APPROVED')
    action = (
      <Button variant="secondary" size="m" loading={busy} iconEnd={<IconExternal size={16} />} onClick={() => void openFile()}>
        {t('open')}
      </Button>
    );
  else if (e.asset?.status === 'PENDING_UPLOAD' || e.asset?.status === 'PROCESSING') status = <StatusChip tone="pending" label={t('checking')} size="s" />;
  else if (e.asset)
    status = <StatusChip tone="danger" label={e.asset.reason ? t('failed', { reason: e.asset.reason }) : t('failedNoReason')} size="s" />;

  return (
    <li className={u.row} style={{ minHeight: 56 }}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <IconEye size={18} />
          <span>{name}</span>
          {status}
        </span>
        {error && (
          <span className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </span>
        )}
        {fallbackUrl && (
          <a className={u.linkButton} href={fallbackUrl} target="_blank" rel="noreferrer noopener" onClick={() => setFallbackUrl(null)}>
            {t('openNow')} <IconExternal size={16} />
          </a>
        )}
      </span>
      {action && <span className={u.rowActions}>{action}</span>}
    </li>
  );
}

function ReviewHistory({ v }: { v: Verification }) {
  const t = useT(verifyCopy);
  const { can } = useRegion();
  const ids = new Set(v.evidenceMediaIds);
  const audit = useAuditFor(`verification:${v.id}`, (e: AuditEvent) => e.resourceId === v.id || (e.action === 'media.private_link.issued' && !!e.resourceId && ids.has(e.resourceId)) || (e.resourceId === v.businessId && e.action.startsWith('business.verification')));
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

function DecidedCard({ v }: { v: Verification }) {
  const t = useT(verifyCopy);
  const label = useDomainLabel();
  const w = useWhen();
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <div className={u.cardTitle}>
          <h2 className={u.h3}>{t('decided')}</h2>
          <StatusChip family="Verification" value={v.status} label={label('verification', v.status)} size="s" />
        </div>
        {v.reviewedAt && <p className={`${u.small} ${u.muted}`}>{t('decidedOn', { date: w.whenZoned(v.reviewedAt, true) })}</p>}
        {v.reason && (
          <p className={u.quote} dir="auto">
            {v.reason}
          </p>
        )}
        {v.business && <p className={`${u.small} ${u.muted}`}>{t('businessNow', { status: label('business', v.business.status) })}</p>}
      </div>
    </Card>
  );
}

function DecisionPanel({ v, onDecided, bare }: { v: Verification; onDecided: () => void; bare?: boolean }) {
  const t = useT(verifyCopy);
  // The desktop panel stays mounted (CSS-hidden) while the phone sheet mounts a second one: unique radio names keep
  // the two groups apart, so the sheet shows the picked option.
  const uid = useId();
  const { locale } = useLocale();
  const router = useRouter();
  const { regionId } = useRegion();
  const regionName = useRegionName();
  const toastRef = useReferenceToast();
  const [choice, setChoice] = useState<Decision>('APPROVED');
  const [dialog, setDialog] = useState(false);
  const name = pickText(v.business?.name, locale).text || v.businessId.slice(-6);

  function describeError(err: unknown): string | null {
    if (!isApiError(err)) return null;
    if (err.code === 'INVALID_STATE_TRANSITION') return t('errors.decided');
    if (err.code === 'CONFLICT_OF_INTEREST') return t('errors.conflict');
    if (err.code === 'NOT_FOUND') return t('errors.notInRegion', { region: regionName });
    return null;
  }

  async function goNext() {
    try {
      const res = await api.get<{ data: Verification[] }>(adminPath(regionId, 'verifications'), { query: { limit: 100 } });
      const next = res.data.find((x) => x.id !== v.id);
      router.push(next ? `/${regionId}/verifications/${next.id}` : `/${regionId}/verifications?done=1`);
    } catch {
      router.push(`/${regionId}/verifications`);
    }
  }

  const body = (
    <div className={u.stack}>
      {!bare && <h2 className={u.h3}>{t('decision')}</h2>}
      <fieldset className={u.fieldset}>
        <legend className={u.legend}>{t('choose')}</legend>
        <div className={u.choiceList}>
          {DECISIONS.map((d) => (
            <label key={d} className={u.radioRow}>
              <input type="radio" name={`decision-${v.id}-${uid}`} value={d} checked={choice === d} onChange={() => setChoice(d)} />
              <span className={u.radioText}>
                <span>{t(`choice.${d}`)}</span>
                <span className={u.radioHint}>{t(`choiceHint.${d}`)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Button variant={choice === 'REJECTED' ? 'danger' : choice === 'APPROVED' ? 'green' : 'primary'} block size="l" onClick={() => setDialog(true)}>
        {t(`button.${choice}`)}
      </Button>
      <ReasonDialog
        open={dialog}
        onClose={() => setDialog(false)}
        title={t('confirmTitle', { action: t(`button.${choice}`), name, region: regionName })}
        consequence={t(`consequence.${choice}`, { name })}
        confirmLabel={t(`button.${choice}`)}
        tone={choice === 'REJECTED' ? 'danger' : choice === 'APPROVED' ? 'green' : 'primary'}
        templates={TEMPLATE_KEYS[choice].map((k) => t(`templates.${choice}.${k}` as 'templates.APPROVED.t1'))}
        describeError={describeError}
        onSubmit={async (reason, key) => {
          try {
            const res = await api.requestMeta<{ data: Business }>('POST', adminPath(regionId, `businesses/${encodeURIComponent(v.businessId)}/verification`), {
              body: { decision: choice, reason },
              idempotencyKey: key,
            });
            toastRef(t(`outcome.${choice}`, { name }), res.requestId, isReplay(res));
            refreshNavCounts();
            setDialog(false);
            await goNext();
          } catch (err) {
            if (isApiError(err) && err.code === 'INVALID_STATE_TRANSITION') onDecided();
            throw err;
          }
        }}
      />
    </div>
  );
  return bare ? body : <Card pad as="section">{body}</Card>;
}
