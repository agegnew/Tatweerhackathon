'use client';

// Shared pieces of the reward screens: product names for PRODUCT rewards, the benefit line, status pills and the
// reward row. A reward is never shown as money, a balance or a sum.
import { useEffect, useMemo, useState } from 'react';
import { pickText, useFormat, useLocale, useT, type Locale } from '@liwa/i18n';
import { api, type Page } from '@/core/api';
import { cleanName } from '@/core/format';
import { photoUrl } from '@/core/photos';
import type { Product } from '@/features/discovery';
import { isUsableGrant, type RewardDefinition, type RewardGrant } from './data';
import { ApiTitle, Pill, Row, type PillTone, type Shops } from './kit';
import k from './loyalty.module.css';
import { minimumSpend, rewardBenefit } from './rules';
import { rewardsCopy } from './rewards-copy';

/** Product names for the eligible variants of PRODUCT rewards: GET /businesses/{id}/products, matched by variant id. */
export function useProductNames(definitions: readonly RewardDefinition[]): Map<string, Product> {
  const key = useMemo(() => {
    const ids = new Set<string>();
    for (const d of definitions) if (d.kind === 'PRODUCT' && d.terms?.eligibleVariantIds?.length) for (const b of d.terms.redeemingBusinessIds ?? []) ids.add(b);
    return [...ids].sort().join(',');
  }, [definitions]);
  const [byVariant, setByVariant] = useState<Map<string, Product>>(() => new Map());

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(
      key.split(',').map((id) =>
        api
          .get<Page<Product>>(`/businesses/${encodeURIComponent(id)}/products?limit=50`, { signal: controller.signal })
          .then((res) => res.data)
          .catch(() => [] as Product[]),
      ),
    ).then((lists) => {
      if (controller.signal.aborted) return;
      setByVariant((prev) => {
        const next = new Map(prev);
        for (const p of lists.flat()) for (const v of p.variants ?? []) next.set(v.id, p);
        return next;
      });
    });
    return () => controller.abort();
  }, [key]);

  return byVariant;
}

/** Product names in the reader's language (without the seed's "Demo " prefix), deduplicated. */
export function itemNames(def: RewardDefinition, products: Map<string, Product>, locale: Locale): string[] {
  const names = (def.terms?.eligibleVariantIds ?? []).map((id) => products.get(id)).filter((p): p is Product => Boolean(p));
  return [...new Set(names.map((p) => cleanName(pickText(p.name, locale).text)))].filter(Boolean);
}

/** "Free Roasted coffee", "10% off", "AED 5.00 off on a purchase of AED 20.00 or more". */
export function useBenefitText(): (def: RewardDefinition, products: Map<string, Product>) => string {
  const t = useT(rewardsCopy);
  const f = useFormat();
  const { locale } = useLocale();
  return (def, products) => {
    const b = rewardBenefit(def);
    let text: string;
    if (b.key === 'off') text = t('benefit.off', { amount: f.money(b.amountMinor) });
    else if (b.key === 'percentOff') text = t('benefit.percentOff', { percent: f.percent(b.fraction) });
    else if (b.key === 'freeItems') {
      const names = itemNames(def, products, locale);
      text = names.length ? t('benefit.freeItems', { items: f.list(names) }) : t('benefit.freeItem');
    } else text = t(`benefit.${b.key}`);
    const min = minimumSpend(def);
    return min ? t('benefit.minSpend', { benefit: text, amount: f.money(min) }) : text;
  };
}

export const GRANT_TONE: Record<string, PillTone> = {
  AVAILABLE: 'green',
  RESERVED: 'ink',
  REDEEMED: 'muted',
  EXPIRED: 'muted',
  REVOKED: 'danger',
};

const KNOWN = ['AVAILABLE', 'RESERVED', 'REDEEMED', 'EXPIRED', 'REVOKED'] as const;

export function GrantPill({ status }: { status: string }) {
  const t = useT(rewardsCopy);
  const known = (KNOWN as readonly string[]).includes(status) ? (status as (typeof KNOWN)[number]) : null;
  if (!known) return null;
  return <Pill tone={GRANT_TONE[known]}>{t(`status.${known}`)}</Pill>;
}

/** Where the reward can be used: one shop by name, or "at 3 shops". */
export function useWhereText(): (def: RewardDefinition, shops: Shops) => string {
  const t = useT(rewardsCopy);
  return (def, shops) => {
    const ids = def.terms?.redeemingBusinessIds ?? [];
    if (ids.length === 1) {
      const name = shops.name(ids[0]);
      return name ? t('atShop', { shop: name }) : '';
    }
    return ids.length ? t('atShops', { count: ids.length }) : '';
  };
}

export function GrantRow({ grant, shops, products }: { grant: RewardGrant; shops: Shops; products: Map<string, Product> }) {
  const t = useT(rewardsCopy);
  const f = useFormat();
  const benefit = useBenefitText();
  const where = useWhereText();
  const def = grant.definition;
  const first = def.terms?.redeemingBusinessIds?.[0];
  const usable = isUsableGrant(grant);
  const whereText = where(def, shops);
  return (
    <Row
      href={`/rewards/${grant.id}`}
      muted={!usable}
      lead={
        first ? (
          // eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own
          <img className={k.thumb} src={photoUrl(shops.photo(first), 'sm')} alt="" />
        ) : undefined
      }
      title={<ApiTitle value={def.title} />}
      sub={
        <>
          <span>
            {benefit(def, products)}
            {whereText && ` · ${whereText}`}
          </span>
          {usable && (
            <>
              <br />
              <span>{t('useBy', { date: f.date(grant.expiresAt, 'medium') })}</span>
            </>
          )}
        </>
      }
      end={<GrantPill status={grant.status} />}
    />
  );
}
