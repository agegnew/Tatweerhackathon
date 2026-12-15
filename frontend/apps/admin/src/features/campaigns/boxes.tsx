'use client';

// Liwa Box packing overview (admin-programs §2.4 Boxes tab, §3.4; FE-037 admin). One card per paid box with one part
// per shop. The assigned operator moves the box along the allowed path; "Completed" needs a note, "Failed" a reason,
// "Shipped" a carrier reference. Shops that have not handed their items over stay visibly unresolved.
import { useRef, useState } from 'react';
import { isApiError, type OrderGroup, type PublicCampaign } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useStatusLabel, useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, Notice, PageHeader, StatusChip } from '@liwa/ui';
import { IconCube } from '@liwa/ui/icons';
import { adminPath, api, fetchAll, isStatus, newIdempotencyKey, seg } from '@/core/api';
import { useRegion, useRegionName } from '@/core/region';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { ListLoading, useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { useQuery } from '@/core/use-query';
import { NameText, SimulatedBadge, useBusinessNames, type NameOf } from '@/features/programs';
import { campaignsCopy } from './copy';
import s from './campaigns.module.css';

type GroupStatus = OrderGroup['fulfillment']['status'];
type Target = 'PREPARING' | 'READY' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';

const HANDED = new Set(['READY', 'SHIPPED']);

/** Allowed next steps from the backend's box state machine. */
function targets(g: OrderGroup): Target[] {
  const st: GroupStatus = g.fulfillment.status;
  const pickup = g.fulfillment.mode === 'HUB_PICKUP';
  const anyHanded = g.orders.some((o) => HANDED.has(o.status));
  switch (st) {
    case 'PENDING':
      return ['READY', 'PREPARING', 'CANCELLED'];
    case 'PREPARING':
      return ['READY', 'CANCELLED'];
    case 'READY':
      return pickup ? ['COMPLETED', 'CANCELLED'] : ['SHIPPED', 'COMPLETED', 'CANCELLED'];
    case 'SHIPPED':
      return ['COMPLETED', 'CANCELLED'];
    case 'DELIVERED':
      return anyHanded ? ['COMPLETED'] : [];
    default:
      return [];
  }
}

function useBoxErrors() {
  const t = useT(campaignsCopy);
  const status = useStatusLabel();
  return (err: unknown): string | null => {
    if (!isApiError(err)) return null;
    const d = err.details[0] ?? {};
    switch (err.code) {
      case 'INVALID_TRANSITION':
        return t('boxes.errors.INVALID_TRANSITION', {
          from: status('Fulfillment', String(d.from ?? '')),
          to: status('Fulfillment', String(d.to ?? '')),
        });
      case 'FULFILLMENT_UNAVAILABLE':
      case 'EVIDENCE_REQUIRED':
      case 'REASON_REQUIRED':
      case 'NOTHING_TO_COMPLETE':
        return t(`boxes.errors.${err.code}`);
      default:
        return null;
    }
  };
}

/** A box card with its parts and (for operators) the next steps. `onChanged` gets the server's new box. */
export function BoxCard({ group: g, nameOf, campaignName, onChanged }: { group: OrderGroup; nameOf: NameOf; campaignName?: string; onChanged: (g: OrderGroup) => void }) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const { regionId, can } = useRegion();
  const toastRef = useReferenceToast();
  const describe = useBoxErrors();
  const [dialog, setDialog] = useState<'COMPLETED' | 'CANCELLED' | 'SHIPPED' | null>(null);
  const [busy, setBusy] = useState<Target | null>(null);
  const [error, setError] = useState<unknown>(null);
  const keys = useRef(new Map<string, string>());
  const canOperate = can('region.fulfillment.operate');
  const handed = g.orders.filter((o) => HANDED.has(o.status) || o.status === 'COMPLETED').length;
  const unresolved = g.orders.filter((o) => o.status === 'CONFIRMED' || o.status === 'PREPARING').length;
  const next = canOperate ? targets(g) : [];
  const pickup = g.fulfillment.mode === 'HUB_PICKUP';

  async function move(to: Target, extra: { evidence?: string; reason?: string; carrierReference?: string } = {}, key?: string) {
    const intent = `${g.id}:${to}:${g.fulfillment.status}`;
    if (!keys.current.has(intent)) keys.current.set(intent, newIdempotencyKey());
    const res = await api.requestMeta<{ data: OrderGroup }>('POST', adminPath(regionId, `order-groups/${seg(g.id)}/fulfillment`), {
      body: { toStatus: to, ...extra },
      idempotencyKey: key ?? keys.current.get(intent)!,
    });
    onChanged(res.body.data);
    toastRef(t(`boxes.done.${to}`), res.requestId);
  }

  async function quick(to: 'PREPARING' | 'READY') {
    setBusy(to);
    setError(null);
    try {
      await move(to);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  const label = (to: Target) => (to === 'COMPLETED' ? t(pickup ? 'boxes.action.COMPLETED_PICKUP' : 'boxes.action.COMPLETED') : t(`boxes.action.${to}`));
  return (
    <li className={s.boxCard}>
      <div className={u.spread}>
        <div className={u.stack} style={{ gap: '0.2rem' }}>
          {campaignName && <p className={`${u.caption} ${u.muted}`}>{campaignName}</p>}
          <h3 className={u.h3}>
            <bdi dir="ltr">{t('boxes.box', { reference: g.reference })}</bdi>
          </h3>
        </div>
        <StatusChip family="Fulfillment" value={g.fulfillment.status} />
      </div>
      <p className={`${u.rowMeta} ${u.tabular}`}>
        <span>
          {t('boxes.total')} <bdi>{f.money(g.money.totalMinor)}</bdi>
        </span>
        <SimulatedBadge />
        <span>{t('boxes.readyCount', { ready: handed, total: g.orders.length })}</span>
      </p>
      {g.fulfillment.carrierReference && <p className={`${u.caption} ${u.muted}`}>{t('boxes.carrier', { reference: g.fulfillment.carrierReference })}</p>}
      <ul className={s.parts}>
        {g.orders.map((o) => {
          const waiting = o.status === 'CONFIRMED' || o.status === 'PREPARING';
          return (
            <li key={o.id} className={waiting ? `${s.part} ${s.partWaiting}` : s.part}>
              <div className={u.spread}>
                <span className={s.partName}>
                  <NameText value={nameOf(o.businessId)} />
                </span>
                {waiting ? <StatusChip tone="pending" label={t('boxes.notHanded')} size="s" /> : <StatusChip family="Order" value={o.status} size="s" />}
              </div>
              <p className={`${u.caption} ${u.muted}`}>
                <bdi dir="ltr">{o.reference}</bdi>
              </p>
              <ul className={s.lines}>
                {o.lines.map((l) => (
                  <li key={l.id}>
                    <span>{l.name}</span>
                    <span className={u.tabular}>×{l.quantity}</span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {error !== null && (
        <Notice tone="danger" live>
          {describe(error) ?? <ErrorState error={error} />}
        </Notice>
      )}
      {next.length > 0 && (
        <div className={s.boxActions}>
          {next.map((to, i) => {
            const variant = to === 'CANCELLED' ? 'ghost' : i === 0 ? 'primary' : 'secondary';
            const onClick = to === 'PREPARING' || to === 'READY' ? () => void quick(to) : () => setDialog(to);
            return (
              <Button key={to} variant={variant} size="l" loading={busy === to} disabled={busy !== null && busy !== to} onClick={onClick}>
                {label(to)}
              </Button>
            );
          })}
        </div>
      )}
      <ReasonDialog
        open={dialog === 'COMPLETED'}
        onClose={() => setDialog(null)}
        title={t('boxes.completeTitle')}
        consequence={
          <>
            {t('boxes.completeConsequence')}
            {unresolved > 0 && (
              <>
                {' '}
                <strong>{t('boxes.unresolved', { count: unresolved })}</strong>
              </>
            )}
          </>
        }
        label={t('boxes.evidence')}
        templates={pickup ? [t('boxes.evidenceTemplates.desk')] : [t('boxes.evidenceTemplates.door'), t('boxes.evidenceTemplates.desk')]}
        max={1000}
        confirmLabel={label('COMPLETED')}
        tone="green"
        describeError={describe}
        onSubmit={async (evidence, key) => {
          await move('COMPLETED', { evidence }, key);
          setDialog(null);
        }}
      />
      <ReasonDialog
        open={dialog === 'CANCELLED'}
        onClose={() => setDialog(null)}
        title={t('boxes.failTitle')}
        consequence={t('boxes.failConsequence')}
        label={t('boxes.failReason')}
        templates={[t('boxes.failTemplates.noShow'), t('boxes.failTemplates.missing')]}
        max={1000}
        confirmLabel={t('boxes.action.CANCELLED')}
        tone="danger"
        describeError={describe}
        onSubmit={async (reason, key) => {
          await move('CANCELLED', { reason }, key);
          setDialog(null);
        }}
      />
      <ReasonDialog
        open={dialog === 'SHIPPED'}
        onClose={() => setDialog(null)}
        title={t('boxes.shipTitle')}
        consequence={t('boxes.shipConsequence')}
        label={t('boxes.carrierLabel')}
        min={1}
        max={200}
        confirmLabel={t('boxes.confirmShip')}
        describeError={describe}
        onSubmit={async (carrierReference, key) => {
          await move('SHIPPED', { carrierReference }, key);
          setDialog(null);
        }}
      />
    </li>
  );
}

type GroupsState = ReturnType<typeof useGroups>;

function useGroups(campaignId?: string) {
  const { regionId, can } = useRegion();
  return useQuery<OrderGroup[]>(can('region.fulfillment.read') ? `order-groups:${regionId}:${campaignId ?? '*'}` : null, async (signal) => {
    const all = await fetchAll<OrderGroup>(adminPath(regionId, 'order-groups'), { limit: 100 }, { signal, maxPages: 5 });
    return campaignId ? all.filter((g) => g.campaignId === campaignId) : all;
  });
}

function GroupList({ q, nameOf, campaignNames }: { q: GroupsState; nameOf: NameOf; campaignNames?: Map<string, string> }) {
  const t = useT(campaignsCopy);
  if (q.error && !q.data) {
    if (isStatus(q.error, 403) || isStatus(q.error, 404)) return <Notice tone="info">{t('boxes.noAccess')}</Notice>;
    return <ErrorState error={q.error} onRetry={q.reload} />;
  }
  if (!q.data) return <ListLoading count={2} height={160} />;
  if (q.data.length === 0) return <EmptyState icon={<IconCube size={26} />} title={t('boxes.empty')} body={t('boxes.emptyBody')} />;
  return (
    <ul className={s.boxes} aria-busy={q.refreshing || undefined}>
      {q.data.map((g) => (
        <BoxCard
          key={g.id}
          group={g}
          nameOf={nameOf}
          campaignName={campaignNames?.get(g.campaignId)}
          onChanged={(next) => q.setData((list) => list?.map((x) => (x.id === next.id ? next : x)))}
        />
      ))}
    </ul>
  );
}

/** Boxes tab of the campaign page. */
export function CampaignBoxes({ campaignId }: { campaignId: string }) {
  const { nameOf } = useBusinessNames();
  const q = useGroups(campaignId);
  return <GroupList q={q} nameOf={nameOf} />;
}

/** /campaigns for members who operate boxes but do not manage campaigns. */
export function AssignedBoxesPage() {
  const t = useT(campaignsCopy);
  const { locale } = useLocale();
  const regionName = useRegionName();
  const { nameOf } = useBusinessNames();
  const q = useGroups();
  const ids = [...new Set((q.data ?? []).map((g) => g.campaignId))].sort();
  const names = useQuery<Map<string, string>>(ids.length ? `box-campaign-names:${ids.join(',')}:${locale}` : null, async (signal) => {
    const out = new Map<string, string>();
    await Promise.all(
      ids.map(async (id) => {
        try {
          const res = await api.get<{ data: PublicCampaign }>(`/campaigns/${seg(id)}`, { signal, quiet: true });
          out.set(id, pickText(res.data.name, locale).text);
        } catch {
          // A paused or ended campaign may not be public any more: the card shows the box only.
        }
      }),
    );
    return out;
  });
  return (
    <div className={u.page}>
      <PageHeader title={t('assigned.title')} subtitle={t('assigned.subtitle', { region: regionName })} />
      {q.data && q.data.length === 0 ? (
        <EmptyState icon={<IconCube size={26} />} title={t('assigned.empty')} body={t('assigned.emptyBody')} />
      ) : (
        <GroupList q={q} nameOf={nameOf} campaignNames={names.data} />
      )}
    </div>
  );
}
