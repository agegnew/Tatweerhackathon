'use client';

// Campaign detail (admin-programs §2.4): take one Liwa Box from draft to live and keep it healthy. The publish checklist
// answers "what is blocking publication?" from the campaign, its participations and what this session proved; the
// server stays the judge (READY means every gate passed; publish errors list the gates that did not). One primary
// action at a time, by stage (§4.1). After every write the campaign and participations are read again.
import { useCallback, useRef, useState, type ReactNode } from 'react';
import type { Campaign, EconomicsProof, Participation, PublicCampaign } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { BackLink, Banner, Button, ButtonLink, Card, ConfirmSheet, EmptyState, ErrorState, LoadingArea, PageHeader, Sheet, SkeletonRows, TabPanel, Tabs } from '@liwa/ui';
import { IconAlert, IconCheckCircle, IconClock, IconExternal, IconFlag, IconInfo, IconPencil } from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { adminPath, api, fetchAll, isNotFound, newIdempotencyKey, seg } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useWhen } from '@/core/format';
import { useRegion } from '@/core/region';
import { useSession } from '@/core/session';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { useQuery } from '@/core/use-query';
import { HistoryList, useAuditFor } from '@/features/activity';
import { NameText, NoAccess, SimulatedBadge, isForbidden, useBusinessNames } from '@/features/programs';
import { CampaignBoxes } from './boxes';
import { useCampaignBuilder } from './builder';
import { CampaignStatusChip } from './campaigns-page';
import { campaignsCopy } from './copy';
import { EconomicsTab } from './economics';
import { CampaignError, useCampaignErrors } from './errors';
import { InviteSheet, MerchantsTab } from './merchants';
import { TermsTab } from './terms-tab';
import { isClosed, missingTerms, needsOperator, otherCosts } from './terms';
import s from './campaigns.module.css';

type Tab = 'terms' | 'merchants' | 'economics' | 'boxes' | 'activity';
type RowState = 'ok' | 'todo' | 'unknown' | 'fail';

interface CheckRow {
  id: string;
  state: RowState;
  title: string;
  detail?: string;
  action?: ReactNode;
}

const proofKey = (campaignId: string) => `liwa.admin.proof:${campaignId}`;
const operatorKey = (campaignId: string, userId: string) => `liwa.admin.operator:${campaignId}:${userId}`;

function readSession<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode: the checklist simply forgets after a reload.
  }
}

export function CampaignDetailPage({ campaignId }: { campaignId: string }) {
  const { can } = useRegion();
  if (!can('region.campaigns.manage')) return <NoAccess section="nav.campaigns" needs={['region.campaigns.manage']} />;
  return <CampaignDetail campaignId={campaignId} />;
}

function CampaignDetail({ campaignId }: { campaignId: string }) {
  const t = useT(campaignsCopy);
  const core = useT(coreCopy);
  const f = useFormat();
  const w = useWhen();
  const { locale } = useLocale();
  const { regionId, can } = useRegion();
  const { me } = useSession();
  const toastRef = useReferenceToast();
  const names = useBusinessNames();
  const describe = useCampaignErrors(names.nameOf);
  const base = adminPath(regionId, `campaigns/${seg(campaignId)}`);

  const q = useQuery<Campaign>(`campaign:${regionId}:${campaignId}`, async (signal) => (await api.get<{ data: Campaign }>(base, { signal })).data);
  const parts = useQuery<Participation[]>(`campaign-parts:${regionId}:${campaignId}`, (signal) => fetchAll<Participation>(`${base}/participations`, { limit: 100 }, { signal, maxPages: 3 }));
  const pub = useQuery<PublicCampaign | null>(`campaign-public:${campaignId}`, async (signal) => {
    try {
      return (await api.get<{ data: PublicCampaign }>(`/campaigns/${seg(campaignId)}`, { signal, quiet: true })).data;
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  });

  const [proof, setProofState] = useState<EconomicsProof | null>(() => readSession<EconomicsProof>(proofKey(campaignId)));
  const [operatorMine, setOperatorMine] = useState<boolean>(() => (me ? readSession<boolean>(operatorKey(campaignId, me.id)) === true : false));
  const [tab, setTab] = useState<Tab>('terms');
  const [sheet, setSheet] = useState<'edit' | 'invite' | 'publish' | 'pause' | null>(null);
  const [checking, setChecking] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const publishKey = useRef<{ version: number; key: string } | null>(null);
  const operatorKeyRef = useRef<string | null>(null);

  const setProof = useCallback(
    (p: EconomicsProof | null) => {
      setProofState(p);
      writeSession(proofKey(campaignId), p);
    },
    [campaignId],
  );

  const reloadAll = () => {
    q.reload();
    parts.reload();
    pub.reload();
  };

  if (q.error && !q.data) {
    if (isForbidden(q.error)) return <NoAccess section="nav.campaigns" needs={['region.campaigns.manage']} />;
    return (
      <div className={u.page}>
        <BackLink href={`/${regionId}/campaigns`}>{t('detail.back')}</BackLink>
        {isNotFound(q.error) ? (
          <EmptyState icon={<IconFlag size={26} />} title={t('detail.notFound')} />
        ) : (
          <ErrorState error={q.error} onRetry={q.reload} />
        )}
      </div>
    );
  }
  if (!q.data)
    return (
      <div className={u.page}>
        <BackLink href={`/${regionId}/campaigns`}>{t('detail.back')}</BackLink>
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={120} />} />
      </div>
    );

  const c = q.data;
  const latest = c.version;
  const served = pub.data && (pub.data.status === 'PUBLISHED' || pub.data.status === 'PAUSED') ? pub.data.version : null;
  const successor = served !== null && served !== latest;
  const closed = isClosed(c.status);
  const allParts = parts.data ?? [];
  const latestParts = allParts.filter((p) => p.campaignVersion === latest);
  const pending = latestParts.filter((p) => p.status === 'INVITED' || p.status === 'PROPOSED');
  const accepted = new Set(latestParts.filter((p) => p.status === 'ACCEPTED').map((p) => p.businessId)).size;
  const minShops = c.rules?.minimumDistinctBusinesses ?? 1;
  const missing = missingTerms(c);
  const mode = c.fulfillmentPlan?.mode;
  const liveOnLatest = (c.status === 'PUBLISHED' || c.status === 'PAUSED') && !successor;
  const gatesPassed = c.status === 'READY' || liveOnLatest;
  const currentProof = proof && proof.campaignVersion === latest ? proof : null;
  const sealed = c.status !== 'DRAFT' || allParts.length > 0;
  const canInvite = !closed && missing.length === 0 && !liveOnLatest;
  const name = pickText(c.name, locale);

  // ----- actions -----------------------------------------------------------------------------------------------
  async function check() {
    setChecking(true);
    setActionError(null);
    try {
      const res = await api.requestMeta<{ data: EconomicsProof }>('POST', `${base}/validate`, { body: {} });
      setProof(res.body.data);
      toastRef(res.body.data.valid ? t('detail.checked') : t('detail.checkedFail'), res.requestId);
      q.reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setChecking(false);
    }
  }

  async function assignMe() {
    if (!me) return;
    setAssigning(true);
    setActionError(null);
    operatorKeyRef.current ??= newIdempotencyKey();
    try {
      const res = await api.requestMeta('POST', `${base}/operators`, {
        body: { userId: me.id, permissions: ['fulfillment.read', 'fulfillment.operate'] },
        idempotencyKey: operatorKeyRef.current,
      });
      setOperatorMine(true);
      writeSession(operatorKey(campaignId, me.id), true);
      toastRef(t('operator.assigned'), res.requestId);
      q.reload();
    } catch (err) {
      operatorKeyRef.current = null;
      setActionError(err);
    } finally {
      setAssigning(false);
    }
  }

  async function publish() {
    if (!publishKey.current || publishKey.current.version !== latest) publishKey.current = { version: latest, key: newIdempotencyKey() };
    setPublishing(true);
    setActionError(null);
    try {
      const res = await api.requestMeta<{ data: Campaign }>('POST', `${base}/publish`, { body: {}, ifMatch: latest, idempotencyKey: publishKey.current.key });
      toastRef(c.status === 'PAUSED' ? t('detail.resumed') : t('detail.published'), res.requestId);
      setSheet(null);
      q.setData(() => res.body.data);
      reloadAll();
    } catch (err) {
      setActionError(err);
    } finally {
      setPublishing(false);
    }
  }

  // ----- the checklist ---------------------------------------------------------------------------------------------
  const rows: CheckRow[] = [];
  rows.push(
    missing.length === 0
      ? { id: 'terms', state: 'ok', title: t('detail.terms') }
      : { id: 'terms', state: 'todo', title: t('detail.terms'), detail: t('detail.termsMissing', { fields: f.list(missing.map((m) => t(`errors.fields.${m}`))) }) },
  );
  rows.push(latestParts.length > 0 || gatesPassed ? { id: 'invited', state: 'ok', title: t('detail.invited', { count: latestParts.length }) } : { id: 'invited', state: 'todo', title: t('detail.notInvited') });
  if (pending.length > 0)
    rows.push({ id: 'answered', state: 'todo', title: t('detail.answered'), detail: t('detail.waitingFor', { names: f.list(pending.map((p) => names.nameOf(p.businessId).text)) }) });
  else if (latestParts.length > 0 && accepted < minShops) rows.push({ id: 'answered', state: 'fail', title: t('detail.answered'), detail: t('detail.below', { accepted, required: minShops }) });
  else
    rows.push({
      id: 'answered',
      state: latestParts.length > 0 || gatesPassed ? 'ok' : 'todo',
      title: t('detail.answered'),
      detail: latestParts.length > 0 ? t('detail.acceptedOf', { accepted, min: minShops }) : undefined,
    });
  if (mode && needsOperator(mode)) {
    const ok = operatorMine || gatesPassed;
    rows.push({
      id: 'operator',
      state: ok ? 'ok' : 'unknown',
      title: t('detail.operator', { mode: t(`mode.${mode}`) }),
      detail: operatorMine ? t('detail.operatorAssigned') : ok ? undefined : t('detail.operatorUnknown'),
      action:
        !operatorMine && !closed ? (
          can('region.fulfillment.manage') ? (
            <Button variant="secondary" size="s" loading={assigning} onClick={() => void assignMe()}>
              {t('operator.assignMe')}
            </Button>
          ) : (
            <span className={`${u.caption} ${u.muted}`}>{t('operator.needsPermission')}</span>
          )
        ) : undefined,
    });
  } else if (mode) rows.push({ id: 'operator', state: 'ok', title: t('detail.operator', { mode: t(`mode.${mode}`) }), detail: t('detail.operatorNotNeeded') });
  if (currentProof) {
    const worst = currentProof.maximumMerchantPayoutMinor + currentProof.otherCostsUpperBoundMinor;
    rows.push({
      id: 'economics',
      state: currentProof.valid ? 'ok' : 'fail',
      title: t('detail.economics'),
      detail: currentProof.valid ? t('detail.economicsOk', { cost: f.money(worst), paid: f.money(currentProof.guaranteedRevenueMinor) }) : t('detail.economicsFail'),
    });
    const needed = worst > currentProof.guaranteedRevenueMinor;
    rows.push({
      id: 'funding',
      state: !needed || currentProof.committedFundingMinor > 0 ? (currentProof.valid || !needed ? 'ok' : 'fail') : 'fail',
      title: t('detail.funding'),
      detail:
        currentProof.committedFundingMinor > 0
          ? t('detail.fundingCommitted', { amount: f.money(currentProof.committedFundingMinor) })
          : needed
            ? t('detail.fundingNeeded')
            : t('detail.fundingNotNeeded'),
    });
  } else {
    rows.push({ id: 'economics', state: gatesPassed ? 'ok' : 'unknown', title: t('detail.economics'), detail: gatesPassed ? undefined : t('detail.economicsNotRun') });
    rows.push({ id: 'funding', state: gatesPassed ? 'ok' : 'unknown', title: t('detail.funding'), detail: gatesPassed ? undefined : t('detail.economicsNotRun') });
  }

  // ----- the one primary action ------------------------------------------------------------------------------------
  let primary: ReactNode = null;
  let secondary: ReactNode = null;
  const liveHref = appUrl('customer', `/box/${c.id}`);
  if (closed) primary = null;
  else if (c.status === 'DRAFT' && missing.length > 0)
    primary = (
      <Button variant="primary" size="l" block onClick={() => setSheet('edit')}>
        {t('detail.finishTerms')}
      </Button>
    );
  else if (c.status === 'DRAFT' && latestParts.length === 0)
    primary = (
      <Button variant="primary" size="l" block onClick={() => setSheet('invite')}>
        {t('detail.invite')}
      </Button>
    );
  else if (pending.length > 0)
    primary = (
      <Button variant="primary" size="l" block disabled>
        {t('detail.waiting', { count: pending.length })}
      </Button>
    );
  else if (c.status === 'PAUSED')
    primary = (
      <Button variant="primary" size="l" block onClick={() => setSheet('publish')}>
        {t('detail.resume')}
      </Button>
    );
  else if (liveOnLatest)
    primary = (
      <ButtonLink href={liveHref} external variant="primary" size="l" block target="_blank" rel="noopener" iconEnd={<IconExternal size={18} />}>
        {t('detail.viewLive')}
      </ButtonLink>
    );
  // Publish only when the server says READY; a session proof counts only for a published box's waiting successor.
  else if (c.status === 'READY' || (!!successor && c.status === 'PUBLISHED' && currentProof?.valid))
    primary = (
      <Button variant="primary" size="l" block onClick={() => setSheet('publish')}>
        {successor ? t('detail.publishVersion', { version: latest }) : t('detail.publish')}
      </Button>
    );
  else
    primary = (
      <Button variant="primary" size="l" block loading={checking} loadingLabel={t('detail.checking')} onClick={() => void check()}>
        {t('detail.check')}
      </Button>
    );
  if (c.status === 'PUBLISHED' && !closed)
    secondary = (
      <Button variant="secondary" size="l" block onClick={() => setSheet('pause')}>
        {t('detail.pause')}
      </Button>
    );
  if (c.status === 'PUBLISHED' && successor)
    secondary = (
      <>
        {secondary}
        <ButtonLink href={liveHref} external variant="ghost" size="l" block target="_blank" rel="noopener" iconEnd={<IconExternal size={18} />}>
          {t('detail.viewLive')}
        </ButtonLink>
      </>
    );

  const tabs: { value: Tab; label: string }[] = [
    { value: 'terms', label: t('detail.tabs.terms') },
    { value: 'merchants', label: t('detail.tabs.merchants') },
    { value: 'economics', label: t('detail.tabs.economics') },
  ];
  if (can('region.fulfillment.read')) tabs.push({ value: 'boxes', label: t('detail.tabs.boxes') });
  if (can('region.audit.read')) tabs.push({ value: 'activity', label: t('detail.tabs.activity') });

  const r = c.rules;
  const summaryBits = [
    t('window', { start: w.day(c.startsAt, true), end: w.day(c.endsAt, true) }),
    c.priceMinor !== undefined ? f.money(c.priceMinor) : t('noPrice'),
    r ? t('ruleItems', { items: r.itemCount, shops: r.minimumDistinctBusinesses === r.maximumDistinctBusinesses ? String(r.minimumDistinctBusinesses) : t('range', { min: r.minimumDistinctBusinesses, max: r.maximumDistinctBusinesses }) }) : null,
  ].filter(Boolean);

  const checklist = (where: 'phone' | 'desk') => (
    <Card as="section" pad className={s.checklist} aria-labelledby={`cd-checklist-${where}`}>
      <div className={u.stack} style={{ gap: '0.2rem' }}>
        <h2 id={`cd-checklist-${where}`} className={u.h3}>
          {t('detail.checklist')}
        </h2>
        <p className={`${u.caption} ${u.muted}`}>{gatesPassed ? t('detail.allDone') : t('detail.checklistHint')}</p>
      </div>
      <ul className={s.checkRows}>
        {rows.map((row) => (
          <li key={row.id} className={s.checkRow} data-state={row.state}>
            <span className={s.checkMark} aria-hidden="true">
              {row.state === 'ok' ? <IconCheckCircle size={20} /> : row.state === 'fail' ? <IconAlert size={20} /> : row.state === 'unknown' ? <IconInfo size={20} /> : <IconClock size={20} />}
            </span>
            <div className={s.checkText}>
              <p className={s.checkTitle}>{row.title}</p>
              {row.detail && <p className={`${u.caption} ${u.muted}`}>{row.detail}</p>}
              {row.action}
            </div>
          </li>
        ))}
      </ul>
      {actionError !== null && sheet === null && <CampaignError error={actionError} describe={describe} onReload={reloadAll} onRetry={() => setActionError(null)} />}
      <div className={`${u.stack} ${u.desktopOnly}`}>
        {primary}
        {secondary}
      </div>
      {!gatesPassed && !closed && <p className={`${u.caption} ${u.muted}`}>{t('detail.serverDecides')}</p>}
    </Card>
  );

  return (
    <div className={`${u.page} ${u.pageWide}`}>
      <BackLink href={`/${regionId}/campaigns`}>{t('detail.back')}</BackLink>
      <PageHeader
        title={<NameText value={name} />}
        subtitle={summaryBits.join(' · ')}
        badges={
          <>
            <CampaignStatusChip status={c.status} />
            <span className={`${u.caption} ${u.muted}`}>{t('termsVersion', { version: latest })}</span>
            {c.fulfillmentPlan && <SimulatedBadge />}
          </>
        }
        actions={
          !closed ? (
            <Button variant="ghost" iconStart={<IconPencil size={18} />} onClick={() => setSheet('edit')}>
              {t('terms.editTerms')}
            </Button>
          ) : undefined
        }
      />
      {successor && <Banner tone="info">{t('detail.waitingVersion', { latest, served: served ?? 1 })}</Banner>}
      <div className={u.split}>
        <div className={`${u.stackLoose} ${s.detailMain}`}>
          <div className={u.phoneOnly}>{checklist('phone')}</div>
          <Tabs id="campaign-tabs" label={t('detail.sections')} items={tabs} value={tab} onChange={setTab} />
          <TabPanel tabsId="campaign-tabs" value="terms" active={tab === 'terms'}>
            <TermsTab campaign={c} onEdit={closed ? undefined : () => setSheet('edit')} otherCosts={otherCosts(c)} />
          </TabPanel>
          <TabPanel tabsId="campaign-tabs" value="merchants" active={tab === 'merchants'}>
            {parts.error && !parts.data ? (
              <ErrorState error={parts.error} onRetry={parts.reload} />
            ) : !parts.data ? (
              <SkeletonRows count={3} height={88} />
            ) : (
              <MerchantsTab campaign={c} participations={allParts} nameOf={names.nameOf} canInvite={canInvite} onInvite={() => setSheet('invite')} />
            )}
          </TabPanel>
          <TabPanel tabsId="campaign-tabs" value="economics" active={tab === 'economics'}>
            <EconomicsTab campaign={c} proof={proof} checking={checking} onCheck={() => void check()} onFunded={() => void check()} nameOf={names.nameOf} />
          </TabPanel>
          {tab === 'boxes' && (
            <TabPanel tabsId="campaign-tabs" value="boxes" active>
              <CampaignBoxes campaignId={c.id} />
            </TabPanel>
          )}
          {tab === 'activity' && (
            <TabPanel tabsId="campaign-tabs" value="activity" active>
              <CampaignActivity campaignId={c.id} />
            </TabPanel>
          )}
        </div>
        <aside className={`${u.sticky} ${u.desktopOnly}`}>{checklist('desk')}</aside>
      </div>

      {(primary || secondary) && (
        <div className={u.actionBar} data-action-bar>
          {/* Pause stays reachable on phones even while a newer version waits for merchants. */}
          {c.status === 'PUBLISHED' ? secondary : null}
          {primary}
        </div>
      )}

      <EditSheet open={sheet === 'edit'} onClose={() => setSheet(null)} campaign={c} sealed={sealed} servedVersion={served ?? undefined} onSaved={reloadAll} />
      <InviteSheet
        open={sheet === 'invite'}
        onClose={() => setSheet(null)}
        campaign={c}
        participations={allParts}
        businesses={names.list}
        nameOf={names.nameOf}
        onInvited={() => {
          setSheet(null);
          setTab('merchants');
          reloadAll();
        }}
      />
      <ConfirmSheet
        open={sheet === 'publish'}
        onClose={() => {
          setSheet(null);
          setActionError(null);
        }}
        title={c.status === 'PAUSED' ? t('detail.resumeTitle') : t('detail.publishTitle', { version: latest })}
        body={c.status === 'PAUSED' ? t('detail.resumeBody', { version: latest }) : t('detail.publishBody')}
        confirmLabel={c.status === 'PAUSED' ? t('detail.resume') : successor ? t('detail.publishVersion', { version: latest }) : t('detail.publish')}
        tone="green"
        busy={publishing}
        onConfirm={() => publish()}
        error={actionError !== null && sheet === 'publish' ? <CampaignError error={actionError} describe={describe} onReload={reloadAll} /> : undefined}
      />
      <ReasonDialog
        open={sheet === 'pause'}
        onClose={() => setSheet(null)}
        title={t('detail.pauseTitle')}
        consequence={t('detail.pauseConsequence')}
        templates={[t('detail.pauseTemplates.stock'), t('detail.pauseTemplates.desk')]}
        confirmLabel={t('detail.pauseConfirm')}
        tone="danger"
        min={1}
        describeError={(err) => {
          const d = describe(err);
          return d ? d.title : null;
        }}
        onSubmit={async (reason, key) => {
          const res = await api.requestMeta<{ data: Campaign }>('POST', `${base}/pause`, { body: { reason }, idempotencyKey: key });
          toastRef(t('detail.paused'), res.requestId);
          setSheet(null);
          q.setData(() => res.body.data);
          reloadAll();
        }}
      />
    </div>
  );
}

function EditSheet({ open, onClose, campaign, sealed, servedVersion, onSaved }: { open: boolean; onClose: () => void; campaign: Campaign; sealed: boolean; servedVersion?: number; onSaved: () => void }) {
  const t = useT(campaignsCopy);
  return (
    <Sheet open={open} onClose={onClose} title={t('builder.editTitle')} size="l">
      {open && <EditBody key={`${campaign.id}:${campaign.version}`} campaign={campaign} sealed={sealed} servedVersion={servedVersion} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

function EditBody({ campaign, sealed, servedVersion, onClose, onSaved }: { campaign: Campaign; sealed: boolean; servedVersion?: number; onClose: () => void; onSaved: () => void }) {
  const t = useT(campaignsCopy);
  const toastRef = useReferenceToast();
  const b = useCampaignBuilder({
    campaign,
    sealed,
    servedVersion,
    onSaved: (_c, requestId) => {
      toastRef(t('builder.changesSaved'), requestId);
      onClose();
      onSaved();
    },
    onReload: () => {
      onClose();
      onSaved();
    },
  });
  return (
    <form
      className={u.stackLoose}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
      }}
    >
      {b.sections}
      {b.notice}
      <div className={s.sheetFooter}>{b.confirming ? b.confirmBlock : b.primary}</div>
    </form>
  );
}

function CampaignActivity({ campaignId }: { campaignId: string }) {
  const q = useAuditFor(`campaign:${campaignId}`, (e) => e.resourceId === campaignId);
  return <HistoryList entries={q.data} loading={q.loading} error={q.error} onRetry={q.reload} />;
}
