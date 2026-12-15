'use client';

// <BoxChildPanel/> (biz-money §2.4, FE-037): the Liwa Box part of a merchant order, for the order detail screen
// (biz-sell owns the page and composes this). It shows the campaign and terms version, who the items go to, the
// buyer's share next to the merchant's agreed payout (they differ on purpose), the statement, the Passport stamp rule
// and what to do when an item is missing. Renders nothing for non-box orders.
import { useMemo } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, MoneyText, Skeleton, StatusChip, TextLink } from '@liwa/ui';
import { useBusiness, useBusinessQuery } from '@/core/business';
import {
  SettlementChip,
  SimBadge,
  fetchParticipationDetail,
  fetchParticipations,
  findSettlementForOrder,
  moneyCopy,
  type MerchantOrder,
  type Order,
  type ParticipationDetail,
} from '@/features/money';
import { campCopy } from './copy';
import s from './campaigns.module.css';

export interface BoxChildPanelProps {
  order: Order | MerchantOrder;
  /** Defaults to the business in the URL. */
  businessId?: string;
  /** Opens the refund sheet with this line selected ("Missing an item?"). */
  onRefundLine?: (lineId: string) => void;
  /** Opens the cancel sheet for this merchant's part. */
  onCancelPart?: () => void;
}

const HUB_MODES = new Set(['HUB_PICKUP', 'HUB_DELIVERY']);
const ANSWERED = new Set(['ACCEPTED', 'WITHDRAWN']);

/**
 * The participation the order was sold under: the campaign the API names (B5), otherwise the answered participation
 * whose products cover the order's items (accepted first, then newest version). Null when it can't be told.
 */
async function findParticipation(businessId: string, order: MerchantOrder, signal: AbortSignal): Promise<ParticipationDetail | null> {
  const list = await fetchParticipations(businessId, signal);
  const campaignId = order.box?.campaignId;
  const variants = new Set(order.lines.map((l) => l.variantId));
  const candidates = list
    .filter((p) => ANSWERED.has(p.status))
    .filter((p) => (campaignId ? p.campaignId === campaignId : [...variants].every((v) => p.products.some((x) => x.variantId === v))))
    // Prefer the terms still accepted, then the newest version.
    .sort((a, b) => Number(b.status === 'ACCEPTED') - Number(a.status === 'ACCEPTED') || b.campaignVersion - a.campaignVersion);
  const best = candidates[0];
  return best ? fetchParticipationDetail(businessId, best.id, signal) : null;
}

export function BoxChildPanel({ order: orderIn, businessId: businessIdIn, onRefundLine, onCancelPart }: BoxChildPanelProps) {
  const order = orderIn as MerchantOrder;
  const t = useT(campCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const businessId = businessIdIn ?? biz.businessId;
  const isBox = order.channel === 'BOX';
  const canCampaigns = biz.can('campaigns.read');
  const canFinance = biz.can('finance.read');

  const participation = useBusinessQuery(isBox && canCampaigns ? ['box-participation', order.id, order.box?.campaignId ?? ''] : null, (signal) =>
    findParticipation(businessId, order, signal),
  );
  const settlement = useBusinessQuery(isBox && canFinance ? ['order-settlement', order.id] : null, (signal) => findSettlementForOrder(businessId, order.id, signal));

  const d = participation.data ?? null;
  const plan = d?.campaignTerms.fulfillmentPlan;
  const hub = plan ? HUB_MODES.has(plan.mode) : true;

  const rows = useMemo(
    () =>
      order.lines.map((l) => {
        const product =
          d?.participation.products.find((x) => x.variantId === l.variantId && x.branchId === order.branchId) ??
          d?.participation.products.find((x) => x.variantId === l.variantId);
        return { line: l, payoutMinor: product ? product.payoutPerUnitMinor * l.quantity : null };
      }),
    [order.lines, order.branchId, d],
  );

  if (!isBox) return null;

  const missingPayout = rows.some((r) => r.payoutMinor === null);
  const totalShare = order.lines.reduce((n, l) => n + l.paidAllocationMinor, 0);
  const payoutTotal = typeof order.box?.payoutMinor === 'number' ? order.box.payoutMinor : d && !missingPayout ? rows.reduce((n, r) => n + (r.payoutMinor ?? 0), 0) : null;
  // The payout column shows whenever it can be known (B5 frozen payout, or the member can read campaigns); a line
  // without a matching participation shows "—" and the note to look in Money.
  const showPayout = payoutTotal !== null || canCampaigns;
  const payoutHead = d ? t('panel.payoutFrom', { n: d.participation.campaignVersion }) : t('panel.payout');
  const canFix = order.status === 'CONFIRMED' || order.status === 'PREPARING' || order.status === 'READY';
  const refundable = order.refundableMinor === undefined || order.refundableMinor > 0;

  return (
    <section className={s.panel} aria-labelledby={`box-panel-${order.id}`}>
      <div className={s.panelHead}>
        <h2 id={`box-panel-${order.id}`} className={s.panelTitle}>
          {t('panel.title')}
        </h2>
        <SimBadge size="s" />
      </div>
      <p className={s.productMeta}>{t('panel.intro')}</p>

      {participation.loading ? (
        <div aria-busy="true">
          <p className="liwa-sr-only" role="status">
            {t('panel.loading')}
          </p>
          <Skeleton height={44} radius={12} />
        </div>
      ) : (
        <ul className={s.lines}>
          <li>
            {d
              ? t('panel.campaign', { name: pickText(d.campaignTerms.name, locale).text, n: d.participation.campaignVersion })
              : t('panel.campaignUnknown')}
          </li>
          {plan &&
            (hub ? (
              <li>{t('panel.handTo', { operator: plan.operatorName, mode: tm(`mode.${plan.mode}`) })}</li>
            ) : (
              <li>{t('panel.shipYourself')}</li>
            ))}
        </ul>
      )}

      {/* Wide screens: a small table. Phones: one card per item. */}
      <table className={s.splitTable}>
        <thead>
          <tr>
            <th scope="col">{t('panel.item')}</th>
            <th scope="col" className={s.num2}>
              {t('panel.qty')}
            </th>
            <th scope="col" className={s.num2}>
              {t('panel.share')}
            </th>
            {showPayout && (
              <th scope="col" className={s.num2}>
                {payoutHead}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ line, payoutMinor }) => (
            <tr key={line.id}>
              <td>
                <span dir="auto">{line.name}</span>
              </td>
              <td className={s.num2}>{t('panel.times', { n: fmt.number(line.quantity) })}</td>
              <td className={s.num2}>
                <MoneyText minor={line.paidAllocationMinor} />
              </td>
              {showPayout && <td className={s.num2}>{payoutMinor !== null ? <MoneyText minor={payoutMinor} /> : '—'}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>{t('panel.total')}</td>
            <td className={s.num2}>
              <MoneyText minor={totalShare} />
            </td>
            {showPayout && <td className={s.num2}>{payoutTotal !== null ? <MoneyText minor={payoutTotal} /> : '—'}</td>}
          </tr>
        </tfoot>
      </table>

      <ul className={s.splitCards}>
        {rows.map(({ line, payoutMinor }) => (
          <li key={line.id} className={s.splitCard}>
            <p className={s.productName}>
              <span dir="auto">{line.name}</span> {t('panel.times', { n: fmt.number(line.quantity) })}
            </p>
            <dl>
              <div>
                <dt>{t('panel.share')}</dt>
                <dd>
                  <MoneyText minor={line.paidAllocationMinor} />
                </dd>
              </div>
              {showPayout && (
                <div>
                  <dt>{payoutHead}</dt>
                  <dd>{payoutMinor !== null ? <MoneyText minor={payoutMinor} /> : '—'}</dd>
                </div>
              )}
            </dl>
          </li>
        ))}
        <li className={`${s.splitCard} ${s.splitCardTotal}`}>
          <dl>
            <div>
              <dt>
                {t('panel.total')} · {t('panel.share')}
              </dt>
              <dd>
                <MoneyText minor={totalShare} />
              </dd>
            </div>
            {showPayout && (
              <div>
                <dt>
                  {t('panel.total')} · {payoutHead}
                </dt>
                <dd>{payoutTotal !== null ? <MoneyText minor={payoutTotal} /> : '—'}</dd>
              </div>
            )}
          </dl>
        </li>
      </ul>

      {showPayout && missingPayout && payoutTotal === null && !participation.loading && <p className={s.productMeta}>{t('panel.noPayout')}</p>}
      <p className={s.productMeta}>{t('panel.different')}</p>

      {canFinance && (settlement.data || settlement.loading) && (
        <div className={s.statement}>
          <span>{t('panel.statement')}:</span>
          {settlement.loading ? (
            <Skeleton width={110} height={24} radius={999} />
          ) : settlement.data ? (
            <>
              <SettlementChip status={settlement.data.status} size="s" />
              <MoneyText minor={settlement.data.amountMinor + settlement.data.adjustmentMinor} />
              <TextLink href={`/${businessId}/settlements?order=${order.id}`}>{t('panel.seeMoney')}</TextLink>
            </>
          ) : null}
        </div>
      )}

      <div className={s.statement}>
        {order.stampStatus && <StatusChip family="StampStatus" value={order.stampStatus} size="s" />}
        <span className={s.productMeta}>{hub ? t('panel.stamp') : t('panel.stampShip')}</span>
      </div>

      {canFix && (onRefundLine || onCancelPart) && (
        <details className={s.missing}>
          <summary>{t('panel.missing')}</summary>
          <p className={s.productMeta}>{t('panel.missing1')}</p>
          <p className={s.productMeta}>{t('panel.missing2')}</p>
          <div className={s.missingActions}>
            {onRefundLine &&
              refundable &&
              order.lines
                .filter((l) => l.refundableMinor === undefined || l.refundableMinor > 0)
                .map((l) => (
                  <Button key={l.id} variant="secondary" size="m" onClick={() => onRefundLine(l.id)}>
                    {t('panel.refundItem', { name: l.name })}
                  </Button>
                ))}
            {onCancelPart && order.status !== 'READY' && (
              <Button variant="ghost" size="m" onClick={onCancelPart}>
                {t('panel.cancelPart')}
              </Button>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
