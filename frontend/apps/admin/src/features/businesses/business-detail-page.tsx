'use client';

// /admin/[regionId]/businesses/[businessId] (admin-ops §3.7): status with its reason, verification history, locations,
// counts and the status history, plus Suspend / Reinstate with a reason. Uses GET …/businesses/{id}; on a server
// without that route it falls back to the public record (verified only) and the activity log.
import Link from 'next/link';
import { useState } from 'react';
import { getAdminBusiness, type AdminBusinessDetail, type AuditEvent, type Branch, type Business } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, Card, EmptyState, ErrorState, LoadingArea, PageHeader, SkeletonRows, StatusChip } from '@liwa/ui';
import { IconBuilding, IconExternal, IconPin } from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { adminPath, api, isNotFound, isRouteMissing } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { NotInRegion } from '@/core/ui/bits';
import { useQuery } from '@/core/use-query';
import { BusinessStatusDialog, type StatusAction } from './business-actions';
import { businessesCopy } from './copy';
import { knownBusinessName, rememberBusinesses } from './names';

type Loaded =
  | { mode: 'admin'; detail: AdminBusinessDetail }
  | { mode: 'public'; business: Business | null; suspension: AuditEvent | null; branches: Branch[] };

export function BusinessDetailPage({ businessId }: { businessId: string }) {
  const t = useT(businessesCopy);
  const core = useT(coreCopy);
  const { regionId, can } = useRegion();
  const [dialog, setDialog] = useState<StatusAction | null>(null);

  const q = useQuery<Loaded>(`biz-detail:${regionId}:${businessId}`, async (signal) => {
    try {
      const res = await getAdminBusiness(regionId, businessId, { signal });
      rememberBusinesses([res.data.business]);
      return { mode: 'admin', detail: res.data };
    } catch (err) {
      if (!isRouteMissing(err)) throw err;
    }
    // Fallback: the public record (verified only) plus the latest suspension in the activity log.
    let business: Business | null = null;
    let branches: Branch[] = [];
    try {
      business = (await api.get<{ data: Business }>(`/businesses/${encodeURIComponent(businessId)}`, { signal })).data;
      rememberBusinesses([business]);
      branches = (await api.get<{ data: Branch[] }>(`/businesses/${encodeURIComponent(businessId)}/branches`, { signal }).catch(() => ({ data: [] }))).data;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    let suspension: AuditEvent | null = null;
    if (can('region.audit.read')) {
      const audit = await api.get<{ data: AuditEvent[] }>(adminPath(regionId, 'audit'), { query: { limit: 100 }, signal });
      const last = audit.data.find((e) => e.resourceId === businessId && (e.action === 'business.suspended' || e.action === 'business.reinstated'));
      suspension = last?.action === 'business.suspended' ? last : null;
    }
    return { mode: 'public', business, suspension, branches };
  });

  const back = <BackLink href={`/${regionId}/businesses`}>{t('detail.back')}</BackLink>;

  if (q.loading)
    return (
      <div className={u.page}>
        {back}
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={140} />} />
      </div>
    );
  if (!q.data) {
    if (isNotFound(q.error))
      return (
        <div className={u.page}>
          <NotInRegion backHref={`/${regionId}/businesses`} backLabel={core('state.backTo', { section: t('title') })} />
        </div>
      );
    return (
      <div className={u.page}>
        {back}
        <ErrorState error={q.error} onRetry={q.reload} />
      </div>
    );
  }

  const data = q.data;
  const fallbackName = knownBusinessName(businessId);
  const view =
    data.mode === 'admin'
      ? {
          business: data.detail.business as Business,
          status: data.detail.business.status,
          reason: data.detail.statusReason,
          since: data.detail.statusChangedAt,
        }
      : data.business
        ? { business: data.business, status: data.business.status, reason: undefined, since: undefined }
        : data.suspension
          ? {
              business: null,
              status: 'SUSPENDED' as const,
              reason: data.suspension.reason,
              since: data.suspension.occurredAt,
            }
          : null;

  if (!view)
    return (
      <div className={u.page}>
        {back}
        <EmptyState icon={<IconBuilding size={26} />} title={t('detail.notPublic')} body={t('detail.notPublicBody')} />
      </div>
    );

  const name = view.business?.name ?? fallbackName ?? null;
  const canSuspend = can('region.businesses.suspend');
  const action: StatusAction | null = view.status === 'VERIFIED' ? 'suspend' : view.status === 'SUSPENDED' ? 'reinstate' : null;

  return (
    <div className={u.page}>
      {back}
      <Header name={name} businessId={businessId} business={view.business} status={view.status} />
      <p className={`${u.small} ${u.muted}`}>{t('detail.cantEdit')}</p>

      <div className={u.split}>
        <div className={u.stackLoose}>
          {view.business && <ProfileCard business={view.business} />}
          {data.mode === 'admin' && <VerificationsCard detail={data.detail} />}
          {data.mode === 'admin' ? (
            <LocationsCard branches={data.detail.branches} />
          ) : (
            data.branches.length > 0 && <LocationsCard branches={data.branches} />
          )}
          {data.mode === 'admin' && <HistoryCard detail={data.detail} />}
        </div>
        <div className={`${u.stackLoose} ${u.sticky}`}>
          <StatusCard status={view.status} reason={view.reason} since={view.since} action={action} canSuspend={canSuspend} onAction={setDialog} />
          {data.mode === 'admin' && <CountsCard detail={data.detail} />}
        </div>
      </div>

      {canSuspend && action && (
        <div className={u.actionBar} data-action-bar>
          <Button variant={action === 'suspend' ? 'danger' : 'green'} onClick={() => setDialog(action)}>
            {action === 'suspend' ? t('suspend') : t('reinstate')}
          </Button>
        </div>
      )}

      <BusinessStatusDialog
        action={dialog}
        business={{ id: businessId, name: name ?? t('unknownName', { suffix: businessId.slice(-6) }) }}
        onClose={() => setDialog(null)}
        onDone={() => q.reload()}
      />
    </div>
  );
}

function Header({ name, businessId, business, status }: { name: Business['name'] | null; businessId: string; business: Business | null; status: Business['status'] }) {
  const t = useT(businessesCopy);
  const label = useDomainLabel();
  const { locale } = useLocale();
  const primary = name ? pickText(name, locale) : null;
  const secondary = name ? pickText(name, locale === 'ar' ? 'en' : 'ar') : null;
  return (
    <PageHeader
      title={<span lang={primary?.lang}>{primary?.text || t('unknownName', { suffix: businessId.slice(-6) })}</span>}
      subtitle={
        <span className={u.inline}>
          {secondary?.text && secondary.text !== primary?.text && <span lang={secondary.lang}>{secondary.text}</span>}
          {business?.category && <span>{label('category', business.category)}</span>}
        </span>
      }
      badges={
        <>
          <StatusChip family="Business" value={status} label={label('business', status)} />
          {business?.isDemo && <StatusChip tone="simulated" label={t('demo')} />}
        </>
      }
      actions={
        status === 'VERIFIED' ? (
          <a className={u.linkButton} href={appUrl('customer', `/businesses/${businessId}`)} target="_blank" rel="noreferrer">
            {t('detail.publicPage')} <IconExternal size={16} />
          </a>
        ) : undefined
      }
    />
  );
}

function StatusCard({
  status,
  reason,
  since,
  action,
  canSuspend,
  onAction,
}: {
  status: Business['status'];
  reason?: string;
  since?: string;
  action: StatusAction | null;
  canSuspend: boolean;
  onAction: (a: StatusAction) => void;
}) {
  const t = useT(businessesCopy);
  const label = useDomainLabel();
  const w = useWhen();
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <div className={u.cardTitle}>
          <h2 className={u.h3}>{t('detail.status')}</h2>
          <StatusChip family="Business" value={status} label={label('business', status)} size="s" />
        </div>
        {since && <p className={`${u.small} ${u.muted}`}>{t('detail.statusSince', { date: w.whenZoned(since, true) })}</p>}
        {reason && (
          <div className={u.stack} style={{ gap: '0.3rem' }}>
            <span className={`${u.caption} ${u.muted}`}>{t('detail.reason')}</span>
            <p className={u.quote} dir="auto">
              {reason}
            </p>
          </div>
        )}
        {!canSuspend ? (
          action && <p className={`${u.small} ${u.muted}`}>{t('detail.noPermission')}</p>
        ) : action ? (
          <div className={u.desktopOnly}>
            <Button variant={action === 'suspend' ? 'danger' : 'green'} block onClick={() => onAction(action)}>
              {action === 'suspend' ? t('suspend') : t('reinstate')}
            </Button>
          </div>
        ) : (
          <p className={`${u.small} ${u.muted}`}>{t('detail.noActions', { status: label('business', status) })}</p>
        )}
      </div>
    </Card>
  );
}

function ProfileCard({ business }: { business: Business }) {
  const t = useT(businessesCopy);
  const { locale } = useLocale();
  const desc = business.description ? pickText(business.description, locale) : null;
  const contact = business.publicContact ?? {};
  const contactBits = [contact.phone, contact.email, contact.website].filter(Boolean) as string[];
  if (!desc?.text && contactBits.length === 0) return null;
  return (
    <Card pad as="section">
      <dl className={u.facts}>
        {desc?.text && (
          <div className={u.fact}>
            <dt>{t('detail.description')}</dt>
            <dd lang={desc.lang} className={u.preWrap}>
              {desc.text}
              {desc.fallback && <span className={`${u.caption} ${u.muted}`}> · {t('detail.englishOnly')}</span>}
            </dd>
          </div>
        )}
        {contactBits.length > 0 && (
          <div className={u.fact}>
            <dt>{t('detail.contact')}</dt>
            <dd>
              {contactBits.map((c) => (
                <bdi key={c} dir="ltr" style={{ display: 'block' }}>
                  {c}
                </bdi>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function VerificationsCard({ detail }: { detail: AdminBusinessDetail }) {
  const t = useT(businessesCopy);
  const label = useDomainLabel();
  const w = useWhen();
  const { regionId, can } = useRegion();
  const canVerify = can('region.businesses.verify');
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('detail.verifications')}</h2>
        {detail.verifications.length === 0 ? (
          <p className={`${u.small} ${u.muted}`}>{t('detail.noVerifications')}</p>
        ) : (
          <ul className={u.history}>
            {detail.verifications.map((v) => (
              <li key={v.id} className={u.stack} style={{ gap: '0.3rem' }}>
                <span className={u.inline}>
                  <StatusChip family="Verification" value={v.status} label={label('verification', v.status)} size="s" />
                  <span className={`${u.small} ${u.muted}`}>
                    {v.reviewedAt ? t('detail.decided', { date: w.day(v.reviewedAt, true) }) : t('detail.submitted', { date: w.day(v.submittedAt, true) })}
                  </span>
                  {canVerify ? (
                    <span className={`${u.small} ${u.muted}`}>{t('detail.documents', { count: v.evidenceMediaIds.length })}</span>
                  ) : (
                    <span className={`${u.small} ${u.muted}`}>{t('detail.evidenceForReviewers')}</span>
                  )}
                </span>
                {v.reason && (
                  <p className={`${u.small} ${u.preWrap}`} dir="auto">
                    “{v.reason}”
                  </p>
                )}
                {canVerify && (
                  <Link className={u.linkButton} href={`/${regionId}/verifications/${v.id}`}>
                    {t('detail.openApplication')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function LocationsCard({ branches }: { branches: Branch[] }) {
  const t = useT(businessesCopy);
  const label = useDomainLabel();
  const w = useWhen();
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('detail.locations')}</h2>
        {branches.length === 0 ? (
          <p className={`${u.small} ${u.muted}`}>{t('detail.noLocations')}</p>
        ) : (
          <ul className={u.history}>
            {branches.map((b) => (
              <li key={b.id} className={u.historyItem}>
                <span className={u.historyIcon}>
                  <IconPin size={16} />
                </span>
                <span className={u.historyText}>
                  <span className={u.inline}>
                    <strong>{b.name}</strong>
                    <StatusChip tone={b.status === 'ACTIVE' ? 'success' : 'ended'} label={label('branchStatus', b.status)} size="s" />
                  </span>
                  <span className={u.muted}>
                    {label('branchKind', b.kind)} · {b.publicAddress}
                  </span>
                  {(b.validFrom || b.validUntil) && (
                    <span className={u.muted}>{t('detail.validDates', { from: b.validFrom ? w.day(b.validFrom, true) : '…', to: b.validUntil ? w.day(b.validUntil, true) : '…' })}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function CountsCard({ detail }: { detail: AdminBusinessDetail }) {
  const t = useT(businessesCopy);
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('detail.counts')}</h2>
        <dl className={u.facts}>
          <div className={u.fact}>
            <dt>{t('detail.activeProducts')}</dt>
            <dd className={u.tabular}>{detail.counts.activeProducts}</dd>
          </div>
          <div className={u.fact}>
            <dt>{t('detail.openReports')}</dt>
            <dd className={u.tabular}>{detail.counts.openReports}</dd>
          </div>
          <div className={u.fact}>
            <dt>{t('detail.openHelp')}</dt>
            <dd className={u.tabular}>{detail.counts.openSupportCases}</dd>
          </div>
        </dl>
      </div>
    </Card>
  );
}

function HistoryCard({ detail }: { detail: AdminBusinessDetail }) {
  const t = useT(businessesCopy);
  const w = useWhen();
  return (
    <Card pad as="section">
      <div className={u.stack}>
        <h2 className={u.h3}>{t('detail.history')}</h2>
        {detail.statusHistory.length === 0 ? (
          <p className={`${u.small} ${u.muted}`}>{t('detail.noHistory')}</p>
        ) : (
          <ul className={u.history}>
            {detail.statusHistory.map((h, i) => (
              <li key={`${h.at}-${i}`} className={u.historyItem}>
                <span className={u.historyIcon}>
                  <IconBuilding size={16} />
                </span>
                <span className={u.historyText}>
                  <strong>{t(`detail.event.${h.event}`)}</strong>
                  {h.reason && <span dir="auto">“{h.reason}”</span>}
                  <span className={u.muted}>{w.whenZoned(h.at, true)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
