'use client';

// The numbered blocks of the terms page (biz-money §2.2): 1 the box, 2 your part, 3 products (read-only here; the
// form is commitment-form.tsx), 4 what you could receive, 5 if something goes wrong, 6 funding, plus "what changed"
// for new terms. Amounts in <bdi> via MoneyText; dates in Liwa time.
import type { ReactNode } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { MoneyText } from '@liwa/ui';
import type { Branch } from '@liwa/api-client';
import { SimBadge, moneyCopy, type Participation, type PublicCampaign } from '@/features/money';
import { campCopy } from './copy';
import { changedTerms, exposureOf, type TermChange } from './commitment';
import type { Catalog } from './use-participation';
import s from './campaigns.module.css';

export function BlockHead({ n, children, extra }: { n: number; children: ReactNode; extra?: ReactNode }) {
  return (
    <h2 className={s.blockHead}>
      <span className={s.num} aria-hidden="true">
        {n}
      </span>
      {children}
      {extra}
    </h2>
  );
}

export function BoxBlock({ terms }: { terms: PublicCampaign }) {
  const t = useT(campCopy);
  const fmt = useFormat();
  const r = terms.rules;
  return (
    <section className={s.block}>
      <BlockHead n={1}>{t('detail.s1')}</BlockHead>
      <ul className={s.lines}>
        {terms.kind === 'BOX' && r && terms.priceMinor !== undefined ? (
          <>
            <li>
              {t('detail.boxRule', {
                count: r.itemCount,
                price: fmt.money(terms.priceMinor),
                min: r.minimumDistinctBusinesses,
                max: r.maximumDistinctBusinesses,
              })}
            </li>
            <li>{t('detail.perSku', { count: r.maximumPerSku })}</li>
            <li>{t('detail.maxBoxes', { count: r.maxBoxes })}</li>
            <li>{r.allowOtherPromotions ? t('detail.otherOffers') : t('detail.noOtherOffers')}</li>
          </>
        ) : (
          <li>{t('detail.otherKind', { kind: t(`kind.${terms.kind}`) })}</li>
        )}
        <li>{t('detail.runs', { from: fmt.date(terms.startsAt), to: fmt.date(terms.endsAt) })}</li>
      </ul>
    </section>
  );
}

export function DutiesBlock({ terms }: { terms: PublicCampaign }) {
  const t = useT(campCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const plan = terms.fulfillmentPlan;
  if (!plan) return null;
  const hub = plan.mode === 'HUB_PICKUP' || plan.mode === 'HUB_DELIVERY';
  return (
    <section className={s.block}>
      <BlockHead n={2} extra={plan.isSimulated ? <SimBadge size="s" /> : undefined}>
        {t('detail.s2')}
      </BlockHead>
      <ul className={s.lines}>
        <li>{hub ? t('detail.hubDuty', { operator: plan.operatorName }) : t('detail.shipDuty')}</li>
        <li>{t('detail.modeLine', { mode: tm(`mode.${plan.mode}`) })}</li>
        {plan.customerInstructions && (
          <li>
            <span lang="en" dir="auto">
              {t('detail.instructions', { text: plan.customerInstructions })}
            </span>
          </li>
        )}
        {plan.coverage.length > 0 && <li>{t('detail.area', { area: fmt.list(plan.coverage) })}</li>}
        <li>{plan.cutoffAt ? t('detail.cutoff', { date: fmt.dateTime(plan.cutoffAt) }) : t('detail.untilEnd')}</li>
        {plan.deliveryMinor > 0 && <li>{t('detail.delivery', { amount: fmt.money(plan.deliveryMinor) })}</li>}
      </ul>
    </section>
  );
}

/** "Dates pack · Demo collection point" style name of a committed item. */
export function useItemName(catalog: Catalog | undefined, terms: PublicCampaign) {
  const t = useT(campCopy);
  return function itemName(variantId: string): ReactNode {
    const item = catalog?.byVariant.get(variantId);
    if (item) {
      return (
        <>
          <LocalizedText value={item.productName} /> · <span dir="auto">{item.label}</span>
        </>
      );
    }
    const eligible = terms.eligibleProducts?.find((e) => e.variant.id === variantId)?.variant;
    if (eligible) return <span dir="auto">{eligible.label}</span>;
    return t('detail.unknownItem');
  };
}

export function ProductsBlock({
  participation,
  terms,
  catalog,
  branches,
  emptyText,
}: {
  participation: Participation;
  terms: PublicCampaign;
  catalog: Catalog | undefined;
  branches: readonly Branch[];
  emptyText?: string;
}) {
  const t = useT(campCopy);
  const fmt = useFormat();
  const itemName = useItemName(catalog, terms);
  const branchName = (id: string) => branches.find((b) => b.id === id)?.name;
  return (
    <section className={s.block}>
      <BlockHead n={3}>{t('detail.s3')}</BlockHead>
      {participation.products.length === 0 ? (
        <p className={s.productMeta}>{emptyText ?? t('detail.noProducts')}</p>
      ) : (
        <ul className={s.products}>
          {participation.products.map((x) => {
            const item = catalog?.byVariant.get(x.variantId);
            const eligible = terms.eligibleProducts?.find((e) => e.variant.id === x.variantId && e.businessId === participation.businessId);
            const price = item?.priceMinor ?? eligible?.variant.priceMinor;
            const sku = item?.sku ?? eligible?.variant.sku;
            const where = branchName(x.branchId);
            return (
              <li key={`${x.variantId}:${x.branchId}`} className={s.product}>
                <p className={s.productName}>
                  {itemName(x.variantId)}
                  {where ? <span className={s.productMeta}> · {where}</span> : null}
                </p>
                {sku && (
                  <p className={s.productMeta}>
                    {t('form.sku', { sku: '' })}
                    <bdi dir="ltr">{sku}</bdi>
                  </p>
                )}
                <p className={s.productMeta}>
                  {price !== undefined && price > 0
                    ? `${t('detail.shopPrice', { price: fmt.money(price) })} · ${t('detail.receivePct', {
                        amount: fmt.money(x.payoutPerUnitMinor),
                        pct: fmt.percent(x.payoutPerUnitMinor / price),
                      })}`
                    : t('detail.receive', { amount: fmt.money(x.payoutPerUnitMinor) })}
                </p>
                <p className={s.productMeta}>
                  {t('detail.committed', { n: fmt.number(x.allocatedQuantity) })}
                  {eligible ? ` · ${t('detail.stillAvailable', { n: fmt.number(eligible.availableQuantity) })}` : ''} ·{' '}
                  {t('detail.maxPerBox', { count: x.maxPerBox })}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function ReceiveBlock({ participation, terms }: { participation: Participation; terms: PublicCampaign }) {
  const t = useT(campCopy);
  if (participation.products.length === 0) return null;
  const e = exposureOf(participation.products, terms.rules);
  return (
    <section className={s.block}>
      <BlockHead n={4} extra={<SimBadge size="s" />}>
        {t('detail.s4')}
      </BlockHead>
      <p className={s.big}>
        {terms.rules
          ? t('detail.upTo', { count: terms.rules.maxBoxes, amount: '' })
          : t('form.summaryAll', { amount: '' })}
        <MoneyText minor={terms.rules ? e.realisticMinor : e.allMinor} />
      </p>
      <p className={s.productMeta}>{t('detail.payoutNote')}</p>
    </section>
  );
}

export function RulesBlock() {
  const t = useT(campCopy);
  return (
    <section className={s.block}>
      <BlockHead n={5}>{t('detail.s5')}</BlockHead>
      <ul className={s.bullets}>
        <li>{t('detail.rule1')}</li>
        <li>{t('detail.rule2')}</li>
        <li>{t('detail.rule3')}</li>
        <li>{t('detail.rule4')}</li>
        <li>{t('detail.rule5')}</li>
      </ul>
    </section>
  );
}

export function FundingBlock({ text }: { text: string }) {
  const t = useT(campCopy);
  if (!text) return null;
  return (
    <section className={s.block}>
      <BlockHead n={6}>{t('detail.s6')}</BlockHead>
      {/* English free text from the API (gap G10): shown as is, marked as English. */}
      <p className={s.funding} lang="en" dir="ltr">
        {text}
      </p>
      <p className={s.productMeta}>{t('detail.fundingNote')}</p>
    </section>
  );
}

function ChangeValue({ change, side }: { change: TermChange; side: 'from' | 'to' }) {
  const t = useT(campCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const v = change[side];
  if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) return <>{t('detail.none')}</>;
  switch (change.key) {
    case 'price':
    case 'delivery':
      return <MoneyText minor={Number(v)} />;
    case 'shops': {
      const [min, max] = v as [number, number];
      return <>{`${min}–${max}`}</>;
    }
    case 'promotions':
      return <>{v ? t('detail.yes') : t('detail.no')}</>;
    case 'dates': {
      const [a, b] = v as [string, string];
      return <>{t('dates', { from: fmt.date(a), to: fmt.date(b) })}</>;
    }
    case 'mode':
      return <>{tm(`mode.${String(v) as 'HUB_PICKUP'}`)}</>;
    case 'coverage':
      return <>{fmt.list(v as string[])}</>;
    case 'cutoff':
      return <>{fmt.dateTime(String(v))}</>;
    case 'operator':
    case 'instructions':
      return <span dir="auto">{String(v)}</span>;
    default:
      return <>{fmt.number(Number(v))}</>;
  }
}

export function ChangesBlock({ previous, next }: { previous: { version: number; terms: PublicCampaign }; next: PublicCampaign }) {
  const t = useT(campCopy);
  const { dir } = useLocale();
  const arrow = dir === 'rtl' ? '←' : '→';
  const changes = changedTerms(previous.terms, next);
  return (
    <section className={s.block} aria-labelledby="terms-changes">
      <h2 id="terms-changes" className={s.blockHead}>
        {t('detail.changedTitle', { n: previous.version })}
      </h2>
      {changes.length === 0 ? (
        <p className={s.productMeta}>{t('detail.changedNone', { n: previous.version })}</p>
      ) : (
        <dl className={s.changes}>
          {changes.map((c) => (
            <div key={c.key}>
              <dt>{t(`detail.changed.${c.key}`)}</dt>
              <dd>
                <ChangeValue change={c} side="from" /> {arrow} <ChangeValue change={c} side="to" />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
