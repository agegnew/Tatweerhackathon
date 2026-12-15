'use client';

// Counter › Pickups (_critic ruling 14): online orders READY for pickup and paid in-store sales waiting for
// handover, with one "Handed over" button each. Same fulfillment call as the order page (If-Match + evidence).
import { useEffect, useState } from 'react';
import type { Order } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, LoadingArea, MoneyText, SearchField, SkeletonRows, toast } from '@liwa/ui';
import { IconBag } from '@liwa/ui/icons';
import { api, errorCode, errorStatus } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { ActionError, evidenceText, isCounterHandover, OrderStatusChip, shortLineName, useAdvanceOrder, useOrderLabels } from '@/features/orders';
import { counterCopy } from './copy';
import s from './counter.module.css';

const REFRESH_MS = 15_000;

const normal = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function PickupsTab({ branchId, branchName }: { branchId: string | null; branchName: string | null }) {
  const t = useT(counterCopy);
  const labels = useOrderLabels();
  const biz = useBusiness();
  const advance = useAdvanceOrder();
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Order | null>(null);
  const [error, setError] = useState<unknown>(null);

  const list = useBusinessQuery<Order[]>(
    ['counter-pickups', branchId],
    async (signal) => {
      const res = await api.get<{ data: Order[] }>(`/businesses/${biz.businessId}/orders`, {
        signal,
        query: { status: 'CONFIRMED,READY', branchId: branchId ?? undefined, limit: 100 },
      });
      return res.data.filter(isCounterHandover);
    },
    { refetchOnFocus: true },
  );

  const reload = list.reload;
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [reload]);

  const q = normal(query);
  const shown = (list.data ?? []).filter((o) => !q || normal(o.reference).includes(q));

  async function handOver() {
    if (!target) return;
    setError(null);
    try {
      const kind = target.fulfillment.mode === 'PICKUP' ? 'collected' : 'handover';
      await advance(target, 'COMPLETED', { evidence: evidenceText(kind, branchName) });
      toast.success(t('pickups.done', { reference: target.reference }));
      list.setData((d) => d?.filter((o) => o.id !== target.id));
      setTarget(null);
      list.reload();
    } catch (err) {
      if (errorStatus(err) === 412 || errorCode(err) === 'INVALID_TRANSITION') list.reload();
      setError(err);
    }
  }

  return (
    <div className={s.page}>
      <SearchField
        label={t('pickups.search')}
        placeholder={t('pickups.search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      <LoadingArea loading={list.loading} label={t('pickups.loading')} fallback={<SkeletonRows count={3} height={120} />}>
        {list.error && !list.data ? (
          <ErrorState error={list.error} title={t('pickups.loadFailed')} onRetry={list.reload} />
        ) : shown.length === 0 ? (
          q ? (
            <p className={s.notice}>{t('pickups.noMatch', { query: query.trim() })}</p>
          ) : (
            <EmptyState icon={<IconBag size={26} />} title={t('pickups.empty')} body={t('pickups.emptyBody')} />
          )
        ) : (
          <ul className={s.rows}>
            {shown.map((o) => (
              <li key={o.id} className={s.pickup}>
                <div className={s.pickupTop}>
                  <bdi dir="ltr" className={s.pickupRef}>
                    {o.reference}
                  </bdi>
                  <MoneyText minor={o.money.totalMinor} />
                </div>
                <p className={s.pickupItems} dir="auto">
                  {o.lines.map((l) => `${shortLineName(l.name)} ×${l.quantity}`).join(', ')}
                </p>
                <div>
                  <OrderStatusChip order={o} size="s" /> <span className={s.ref}>{labels.channel(o)}</span>
                </div>
                <div className={s.pickupActions}>
                  <Button variant="green" size="m" block onClick={() => setTarget(o)}>
                    {t('pickups.handedOver')}
                  </Button>
                  {biz.can('orders.read') && (
                    <ButtonLink href={`/${biz.businessId}/orders/${o.id}`} variant="ghost" size="m">
                      {t('pickups.viewOrder')}
                    </ButtonLink>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </LoadingArea>

      <ConfirmSheet
        open={target !== null}
        onClose={() => {
          setTarget(null);
          setError(null);
        }}
        title={target ? t('pickups.confirmTitle', { reference: target.reference }) : ''}
        body={t('pickups.confirmBody')}
        tone="green"
        confirmLabel={t('pickups.confirm')}
        onConfirm={handOver}
        error={error ? <ActionError error={error} /> : undefined}
      />
    </div>
  );
}
