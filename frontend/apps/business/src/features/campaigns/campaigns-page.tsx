'use client';

// /business/[businessId]/campaigns (biz-money §2.1, FE-035/FE-037): invitations to answer, the campaigns the shop
// is in, its Liwa Box orders, and past campaigns. Read-only list: every answer happens on the terms page.
import { useMemo, useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, PageHeader, Sheet, SkeletonRows } from '@liwa/ui';
import { IconChevronDown, IconGift } from '@liwa/ui/icons';
import { isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { BoxOrdersList, isToDo, useBoxOrders } from './box-orders';
import { CampaignCard } from './campaign-card';
import { campCopy } from './copy';
import { groupOf, type ChipState } from './state';
import { entryChip, useCampaigns, type CampaignEntry } from './use-campaigns';
import s from './campaigns.module.css';

interface Row {
  entry: CampaignEntry;
  chip: ChipState;
}

export function CampaignsPage() {
  const t = useT(campCopy);
  const biz = useBusiness();
  const campaigns = useCampaigns();
  const boxOrders = useBoxOrders();
  const [aboutOpen, setAboutOpen] = useState(false);

  const view = useMemo(() => {
    const data = campaigns.data;
    if (!data) return null;
    const rows: Row[] = data.entries.map((entry) => ({ entry, chip: entryChip(entry, data.served) }));
    const needs = rows.filter((r) => groupOf(r.chip) === 'needs');
    const yours = rows.filter((r) => groupOf(r.chip) === 'yours');
    const past = rows.filter((r) => groupOf(r.chip) === 'past');
    // A newer version waiting for an answer, per campaign (shown as a strip on the served card).
    const newerByCampaign = new Map<string, number>();
    for (const r of needs) {
      const prev = newerByCampaign.get(r.entry.participation.campaignId) ?? 0;
      newerByCampaign.set(r.entry.participation.campaignId, Math.max(prev, r.entry.participation.campaignVersion));
    }
    const boxCampaigns = new Set(rows.filter((r) => r.entry.detail?.campaignTerms.kind === 'BOX' && groupOf(r.chip) !== 'needs').map((r) => r.entry.participation.campaignId));
    return { rows, needs, yours, past, newerByCampaign, boxCampaigns, served: data.served };
  }, [campaigns.data]);

  if (campaigns.error && isForbidden(campaigns.error)) return <NoAccess kind="section" section="campaigns" />;

  // Open Liwa Box orders per campaign: by the order's own campaign link when the API gives it (B5), otherwise only
  // when the business is in exactly one box campaign (anything else would be a guess).
  const toDoFor = (campaignId: string): number | undefined => {
    const orders = boxOrders.data;
    if (!orders || !view) return undefined;
    const open = orders.filter(isToDo);
    if (open.some((o) => o.box?.campaignId)) return open.filter((o) => o.box?.campaignId === campaignId).length;
    return view.boxCampaigns.size === 1 && view.boxCampaigns.has(campaignId) ? open.length : undefined;
  };

  const showBoxOrders = biz.can('orders.read') && (!!boxOrders.data?.length || !!view?.boxCampaigns.size || !!boxOrders.error);
  const empty = view !== null && view.rows.length === 0;

  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {campaigns.loading ? (
        <div aria-busy="true">
          <p className="liwa-sr-only" role="status">
            {t('loading')}
          </p>
          <SkeletonRows count={3} height={150} />
        </div>
      ) : campaigns.error ? (
        <ErrorState error={campaigns.error} title={t('loadFailed')} onRetry={campaigns.reload} />
      ) : empty ? (
        <EmptyState
          icon={<IconGift size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          secondaryAction={
            <Button variant="ghost" onClick={() => setAboutOpen(true)}>
              {t('whatIsBox')}
            </Button>
          }
        />
      ) : view ? (
        <>
          {view.needs.length > 0 && (
            <section className={s.section} aria-labelledby="camp-needs">
              <h2 id="camp-needs" className={s.sectionHead}>
                <span className={s.dot} aria-hidden="true" />
                {t('needsAnswer')}
              </h2>
              <ul className={s.cards}>
                {view.needs.map((r) => (
                  <li key={r.entry.participation.id}>
                    <CampaignCard entry={r.entry} chip={r.chip} onRetry={() => void campaigns.retryDetail(r.entry.participation.id)} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {view.yours.length > 0 && (
            <section className={s.section} aria-labelledby="camp-yours">
              <h2 id="camp-yours" className={s.sectionHead}>
                {t('yours')}
              </h2>
              <ul className={s.cards}>
                {view.yours.map((r) => {
                  const cid = r.entry.participation.campaignId;
                  const newerVersion = view.newerByCampaign.get(cid);
                  const newer =
                    newerVersion !== undefined && newerVersion > r.entry.participation.campaignVersion
                      ? { version: newerVersion, served: view.served[cid] ?? null }
                      : null;
                  return (
                    <li key={r.entry.participation.id}>
                      <CampaignCard
                        entry={r.entry}
                        chip={r.chip}
                        newer={newer}
                        boxToDo={toDoFor(cid)}
                        onRetry={() => void campaigns.retryDetail(r.entry.participation.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      ) : null}

      {showBoxOrders && <BoxOrdersList query={boxOrders} />}

      {view && view.past.length > 0 && (
        <details className={s.past}>
          <summary>
            {t('past', { count: view.past.length })}
            <IconChevronDown size={18} aria-hidden="true" />
          </summary>
          <ul className={s.cards}>
            {view.past.map((r) => (
              <li key={r.entry.participation.id}>
                <CampaignCard entry={r.entry} chip={r.chip} onRetry={() => void campaigns.retryDetail(r.entry.participation.id)} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {view && !empty && (
        <button type="button" className={s.linkButton} onClick={() => setAboutOpen(true)}>
          {t('whatIsBox')}
        </button>
      )}

      <Sheet
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        title={t('whatIsBox')}
        variant="center"
        size="s"
        footer={
          <Button variant="primary" block onClick={() => setAboutOpen(false)}>
            {t('gotIt')}
          </Button>
        }
      >
        <div className={s.sheetText}>
          <p>{t('box1')}</p>
          <p>{t('box2')}</p>
          <p>{t('box3')}</p>
        </div>
      </Sheet>
    </div>
  );
}
