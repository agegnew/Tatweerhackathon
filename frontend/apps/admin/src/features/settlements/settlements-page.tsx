'use client';

// Money › Settlements (admin-programs §2.5, FE-037 admin): what each merchant is owed from Liwa Box sales, and the
// simulated release. Always simulated (no money moves). Cards only; the release button is full width in its card.
// The shell draws the Money tabs (Settlements | Payment checks) above this page.
import { useMemo, useRef, useState } from 'react';
import { isApiError, type OrderGroup, type Settlement } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Banner, Button, ConfirmSheet, EmptyState, ErrorState, Notice, PageHeader, StatusChip } from '@liwa/ui';
import { IconWallet } from '@liwa/ui/icons';
import { adminPath, api, fetchAll, newIdempotencyKey, seg } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useRegion } from '@/core/region';
import { FilterChips, ListLoading, LoadMore, useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { useList, useQuery } from '@/core/use-query';
import { NameText, NoAccess, SimulatedBadge, isForbidden, useBusinessNames, type NameOf } from '@/features/programs';
import { settlementsCopy } from './copy';
import s from './settlements.module.css';

type Filter = 'all' | 'ready' | 'held' | 'released';
type Status = Settlement['status'];
type HeldCode = 'REFUND_OPEN' | 'DISPUTED' | 'ORDER_CANCELLED' | 'FUNDING_SHORTFALL' | 'RECONCILIATION_MISMATCH';
const HELD_CODES: readonly string[] = ['REFUND_OPEN', 'DISPUTED', 'ORDER_CANCELLED', 'FUNDING_SHORTFALL', 'RECONCILIATION_MISMATCH'];

const TONE: Record<Status, 'pending' | 'info' | 'danger' | 'success' | 'ended'> = {
  PENDING: 'pending',
  ELIGIBLE: 'info',
  HELD: 'danger',
  SIMULATED_PAID: 'success',
  REVERSED: 'ended',
};

const MATCH: Record<Filter, (st: Status) => boolean> = {
  all: () => true,
  ready: (st) => st === 'ELIGIBLE',
  held: (st) => st === 'HELD',
  released: (st) => st === 'SIMULATED_PAID',
};

export function SettlementsPage() {
  const { can } = useRegion();
  if (!can('region.campaigns.finance')) return <NoAccess section="nav.settlements" needs={['region.campaigns.finance']} />;
  return <Settlements />;
}

function Settlements() {
  const t = useT(settlementsCopy);
  const core = useT(coreCopy);
  const { regionId, can } = useRegion();
  const names = useBusinessNames();
  const [filter, setFilter] = useState<Filter>('all');
  const [heldWhy, setHeldWhy] = useState<Record<string, HeldCode>>({});
  const list = useList<Settlement>(`settlements:${regionId}`, (cursor, signal) =>
    api.get<{ data: Settlement[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'settlements'), { query: { limit: 100, cursor }, signal }),
  );
  // Order and box references, when this person can read box fulfillment (otherwise the order id, shortened).
  const groups = useQuery<OrderGroup[]>(can('region.fulfillment.read') ? `settlement-groups:${regionId}` : null, (signal) =>
    fetchAll<OrderGroup>(adminPath(regionId, 'order-groups'), { limit: 100 }, { signal, maxPages: 5 }),
  );
  const refs = useMemo(() => {
    const m = new Map<string, { order: string; box: string }>();
    for (const g of groups.data ?? []) for (const o of g.orders) m.set(o.id, { order: o.reference, box: g.reference });
    return m;
  }, [groups.data]);

  if (list.error && !list.data && isForbidden(list.error)) return <NoAccess section="nav.settlements" needs={['region.campaigns.finance']} />;

  const items = list.data ?? [];
  const counts = { PENDING: 0, ELIGIBLE: 0, HELD: 0, SIMULATED_PAID: 0, REVERSED: 0 } as Record<Status, number>;
  for (const x of items) counts[x.status] = (counts[x.status] ?? 0) + 1;
  const shown = items.filter((x) => MATCH[filter](x.status));
  const options: { value: Filter; label: string; count?: number }[] = [
    { value: 'all', label: t('filter.all'), count: items.length },
    { value: 'ready', label: t('filter.ready'), count: counts.ELIGIBLE },
    { value: 'held', label: t('filter.held'), count: counts.HELD },
    { value: 'released', label: t('filter.released'), count: counts.SIMULATED_PAID },
  ];

  return (
    <div className={u.page}>
      <PageHeader title={core('nav.settlements')} subtitle={t('subtitle')} />
      <Banner tone="info" icon={<IconWallet size={18} />}>
        {t('banner')}
      </Banner>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.loading ? (
        <ListLoading count={3} height={168} />
      ) : items.length === 0 ? (
        <EmptyState icon={<IconWallet size={26} />} title={t('empty')} body={t('emptyBody')} />
      ) : (
        <>
          <p className={`${u.small} ${u.muted} ${u.tabular}`}>
            {t('summary', { pending: counts.PENDING, eligible: counts.ELIGIBLE, held: counts.HELD, paid: counts.SIMULATED_PAID, reversed: counts.REVERSED })}
          </p>
          <FilterChips<Filter> label={t('filter.label')} options={options} value={filter} onChange={setFilter} />
          {shown.length === 0 ? (
            <p className={s.none}>{t('emptyFilter')}</p>
          ) : (
            <ul className={s.cards} aria-busy={list.refreshing || undefined}>
              {shown.map((x) => (
                <SettlementCard
                  key={x.id}
                  item={x}
                  nameOf={names.nameOf}
                  refs={refs.get(x.orderId)}
                  heldWhy={heldWhy[x.id]}
                  onHeld={(code) => setHeldWhy((cur) => ({ ...cur, [x.id]: code }))}
                  onChanged={(next) => list.setItems((all) => all.map((y) => (y.id === next.id ? next : y)))}
                  onStale={list.reload}
                />
              ))}
            </ul>
          )}
          <LoadMore hasMore={!!list.nextCursor} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
        </>
      )}
    </div>
  );
}

function SettlementCard({
  item: x,
  nameOf,
  refs,
  heldWhy,
  onHeld,
  onChanged,
  onStale,
}: {
  item: Settlement;
  nameOf: NameOf;
  refs?: { order: string; box: string };
  heldWhy?: HeldCode;
  onHeld: (code: HeldCode) => void;
  onChanged: (s: Settlement) => void;
  onStale: () => void;
}) {
  const t = useT(settlementsCopy);
  const f = useFormat();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const key = useRef<string | null>(null);
  const net = x.amountMinor + x.adjustmentMinor;
  const business = nameOf(x.businessId);

  function explain(err: unknown): string | null {
    if (!isApiError(err)) return null;
    const d = err.details[0] ?? {};
    const code = typeof d.code === 'string' ? d.code : '';
    if (err.code === 'SETTLEMENT_HELD') {
      if (HELD_CODES.includes(code)) {
        onHeld(code as HeldCode);
        return t(`held.${code as HeldCode}`);
      }
      return t('explain.HELD');
    }
    if (err.code === 'SETTLEMENT_NOT_ELIGIBLE') return code === 'NOTHING_PAYABLE' ? t('errors.NOTHING_PAYABLE') : t('errors.NOT_COMPLETED');
    if (err.code === 'SETTLEMENT_ALREADY_RELEASED') {
      onStale();
      return t('errors.ALREADY_RELEASED');
    }
    if (err.code === 'CONFLICT_OF_INTEREST') return t('errors.CONFLICT_OF_INTEREST');
    if (err.code === 'FEATURE_DISABLED') return t('errors.FEATURE_DISABLED');
    if (err.status === 404 && !/^Cannot /.test(err.message)) return t('errors.NOT_FOUND');
    return null;
  }

  async function release() {
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setError(null);
    setFailure(null);
    try {
      const res = await api.requestMeta<{ data: Settlement }>('POST', adminPath(regionId, `settlements/${seg(x.id)}/simulate-release`), { idempotencyKey: key.current });
      key.current = null;
      onChanged(res.body.data);
      setOpen(false);
      toastRef(t('released'), res.requestId);
    } catch (err) {
      // A lost connection keeps the key, so a retry cannot release twice; a real answer starts a new intent.
      if (!(isApiError(err) && err.isNetwork)) key.current = null;
      const text = explain(err);
      if (text) setError(text);
      else setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  const reference = refs ? t('order', { reference: refs.order }) : t('orderId', { suffix: x.orderId.slice(-6) });
  return (
    <li className={s.card}>
      <div className={u.spread}>
        <span className={s.business}>
          <NameText value={business} />
        </span>
        <StatusChip tone={TONE[x.status]} label={t(`status.${x.status}`)} size="s" />
      </div>
      <p className={`${u.caption} ${u.muted}`}>
        <bdi dir="ltr">{reference}</bdi>
        {refs && (
          <>
            {' · '}
            <bdi dir="ltr">{t('box', { reference: refs.box })}</bdi>
          </>
        )}
      </p>
      <dl className={s.amounts}>
        <div>
          <dt>{t('agreed')}</dt>
          <dd>
            <bdi>{f.money(x.amountMinor)}</bdi>
          </dd>
        </div>
        <div>
          <dt>{t('adjustments')}</dt>
          <dd>
            <bdi>{f.money(x.adjustmentMinor)}</bdi>
          </dd>
        </div>
        <div className={s.net}>
          <dt>{t('net')}</dt>
          <dd>
            <bdi>{f.money(net)}</bdi> <SimulatedBadge />
          </dd>
        </div>
      </dl>
      <p className={`${u.small}`}>{x.status === 'HELD' && heldWhy ? t(`held.${heldWhy}`) : t(`explain.${x.status}`)}</p>
      {x.status === 'SIMULATED_PAID' && x.adjustmentMinor < 0 && <p className={`${u.small} ${s.recovery}`}>{t('recovery', { amount: f.money(-x.adjustmentMinor) })}</p>}
      {x.adjustmentMinor !== 0 && <p className={`${u.caption} ${u.muted}`}>{t('refundNote')}</p>}
      {error && !open && (
        <Notice tone="danger" live>
          {error}
        </Notice>
      )}
      {failure !== null && !open && <ErrorState error={failure} />}
      {x.status === 'ELIGIBLE' && (
        <Button variant="primary" size="l" block onClick={() => setOpen(true)}>
          {t('release')}
        </Button>
      )}
      <ConfirmSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('confirmTitle')}
        body={t('confirmBody', { amount: f.money(net), business: business.text })}
        confirmLabel={t('confirmLabel')}
        tone="green"
        busy={busy}
        onConfirm={() => release()}
        error={error ? <Notice tone="danger">{error}</Notice> : failure !== null ? <ErrorState error={failure} /> : undefined}
      />
    </li>
  );
}
