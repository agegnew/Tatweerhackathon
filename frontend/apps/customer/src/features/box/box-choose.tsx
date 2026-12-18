'use client';

// The "choose" step of the Liwa Box builder, built like a bakery's box builder: the open box stays at the top of the
// screen, a tap on a product drops it into the next compartment, a tap on it in the box takes it out, and "Fill for me"
// completes the box within the rules. Products are chips grouped by shop; the sticky bar holds the one primary action.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { photoUrl, productPhoto } from '@/core/photos';
import { IconCalendar, IconCheck, IconPin, IconShield, IconStore, IconBag } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { boxArtFor, flatArtSrc } from './box-art';
import { BoxTray, TRAY_SLOTS, type TrayItem } from './box-tray';
import { boxCopy, type BoxT } from './copy';
import { campaignShops, localName, pickupText, type BoxNames } from './data';
import { addBlockReason, autoFill, placeUnits, qtyOf, unitKeys, type BlockReason, type BoxStatus } from './rules';
import type { Campaign, EligibleProduct, Selection } from './types';
import b from './box.module.css';

/** A chosen item the server or the rules say is not possible as chosen. */
export type ItemProblem = BlockReason | { kind: 'GONE' };

export function RuleCard({ campaign }: { campaign: Campaign }) {
  const t = useT(boxCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { rules, fulfillmentPlan: plan } = campaign;
  const delivery = plan.deliveryMinor ?? 0;
  const price = delivery > 0 ? t('rule.plusDelivery', { price: f.money(campaign.priceMinor), fee: f.money(delivery) }) : f.money(campaign.priceMinor);
  const operator = pickupText(plan.operatorName, locale);
  return (
    <section className={`${u.card} ${u.cardPad} ${b.rules}`} aria-labelledby="box-rule">
      <div className={u.spread} style={{ alignItems: 'flex-start' }}>
        <h2 id="box-rule" className={b.ruleHead}>
          {t('rule.chooseExactly', { count: rules.itemCount, price })}
        </h2>
        {plan.isSimulated && <span className={b.simPill}>{t('rule.simulated')}</span>}
      </div>
      <details className={b.ruleMore}>
        <summary>{t('rule.details')}</summary>
      <ul className={b.ruleList}>
        <li>
          <IconStore size={17} />
          <span>
            {rules.minimumDistinctBusinesses === rules.maximumDistinctBusinesses
              ? t('rule.shopsExact', { count: rules.minimumDistinctBusinesses })
              : t('rule.shopsRange', { min: rules.minimumDistinctBusinesses, max: rules.maximumDistinctBusinesses })}
          </span>
        </li>
        <li>
          <IconBag size={17} />
          <span>
            {rules.maximumPerSku === 1 ? t('rule.onePerItem') : t('rule.upToPerItem', { max: rules.maximumPerSku })}
            {rules.allowOtherPromotions === false ? ` · ${t('rule.noOtherOffers')}` : ''}
          </span>
        </li>
        {operator && (
          <li>
            <IconPin size={17} />
            <span dir="auto">{plan.mode === 'HUB_PICKUP' ? t('rule.pickup', { operator }) : t('rule.delivery', { operator })}</span>
          </li>
        )}
        {plan.coverage && plan.coverage.length > 0 && plan.mode !== 'HUB_PICKUP' && (
          <li>
            <IconPin size={17} />
            <span dir="auto">{t('rule.area', { areas: f.list(plan.coverage) })}</span>
          </li>
        )}
        <li>
          <IconShield size={17} />
          <span>{t('rule.stamps')}</span>
        </li>
        {(campaign.endsAt || plan.cutoffAt) && (
          <li>
            <IconCalendar size={17} />
            <span>
              {campaign.endsAt ? t('rule.openUntil', { date: f.dateTime(campaign.endsAt) }) : ''}
              {campaign.endsAt && plan.cutoffAt ? ' · ' : ''}
              {plan.cutoffAt ? t('rule.orderBy', { date: f.dateTime(plan.cutoffAt) }) : ''}
            </span>
          </li>
        )}
      </ul>
      {plan.customerInstructions && (
        <p className={b.ruleNote} dir="auto">
          {pickupText(plan.customerInstructions, locale)}
        </p>
      )}
      {campaign.description && <p className={`${u.small} ${u.muted}`}>{localName(campaign.description, locale)}</p>}
      </details>
    </section>
  );
}

function reasonText(t: BoxT, r: BlockReason): string {
  switch (r.kind) {
    case 'STOCK_LIMIT':
      return t('choose.reasons.STOCK_LIMIT', { count: r.available });
    case 'MAX_PER_BOX':
    case 'MAX_SHOPS':
    case 'MAX_PER_SKU':
      return t(`choose.reasons.${r.kind}`, { max: r.max });
    default:
      return t(`choose.reasons.${r.kind}`);
  }
}

function problemText(t: BoxT, p: ItemProblem): string {
  switch (p.kind) {
    case 'GONE':
    case 'SOLD_OUT':
    case 'ONE_PER_BOX':
      return t(`choose.problem.${p.kind}`);
    case 'STOCK_LIMIT':
      return t('choose.problem.STOCK_LIMIT', { count: p.available });
    case 'MAX_PER_BOX':
      return t('choose.problem.MAX_PER_BOX', { max: p.max });
    default:
      return reasonText(t, p);
  }
}

function shortText(t: BoxT, r: BlockReason): string {
  switch (r.kind) {
    case 'STOCK_LIMIT':
      return t('short.STOCK_LIMIT', { count: r.available });
    case 'MAX_PER_BOX':
    case 'MAX_PER_SKU':
      return t(`short.${r.kind}`, { max: r.max });
    case 'MAX_SHOPS':
      return t('short.MAX_SHOPS');
    default:
      return t(`short.${r.kind}`);
  }
}

/** The product's picture: its flat-lay cutout, or the shop's photo as a small tile. */
function pictureOf(p: EligibleProduct): { src: string; tile: boolean } {
  const art = boxArtFor(p.variant.label);
  return art ? { src: flatArtSrc(art), tile: false } : { src: photoUrl(productPhoto(p.variant.label, 'dunes'), 'sm'), tile: true };
}

interface ChipProps {
  campaign: Campaign;
  product: EligibleProduct;
  selection: Selection;
  name: string;
  problem?: ItemProblem;
  locked: boolean;
  onTap: (p: EligibleProduct) => void;
}

function ProductChip({ campaign, product: p, selection, name, problem, locked, onTap }: ChipProps) {
  const t = useT(boxCopy);
  const f = useFormat();
  const q = qtyOf(selection, p);
  const block = addBlockReason(campaign, selection, p);
  const pic = pictureOf(p);
  // A chosen item that cannot take one more is taken out by the same tap (most items are one per box).
  const removes = q > 0 && block !== null;
  const disabled = locked || (q === 0 && block !== null);
  const sub = problem && q > 0 ? problemText(t, problem) : q === 0 && block ? shortText(t, block) : f.money(p.variant.priceMinor);
  return (
    <li>
      <button
        type="button"
        className={`${b.fl} ${q > 0 ? b.flOn : ''} ${problem && q > 0 ? b.flProblem : ''}`}
        aria-pressed={q > 0}
        aria-disabled={disabled || undefined}
        aria-label={removes ? t('choose.remove', { name }) : q > 0 ? t('choose.addOne', { name }) : t('choose.add', { name })}
        onClick={() => !disabled && onTap(p)}
      >
        <span className={b.flPic}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a flat-lay cutout of the product, or its photo */}
          <img className={pic.tile ? b.flTile : undefined} src={pic.src} alt="" loading="lazy" draggable={false} />
        </span>
        <span className={b.flText}>
          <span className={b.flName} dir="auto">
            {name}
          </span>
          <span className={b.flSub}>{sub}</span>
        </span>
        <span className={b.flBadge} aria-hidden="true">
          {q > 1 ? `×${q}` : <IconCheck size={14} />}
        </span>
      </button>
    </li>
  );
}

export interface ChooseProps {
  campaign: Campaign;
  selection: Selection;
  status: BoxStatus;
  names: BoxNames;
  problems: Record<string, ItemProblem>;
  /** Paused, ended or busy: nothing can be changed. */
  locked: boolean;
  onQuantity: (p: EligibleProduct, quantity: number) => void;
  /** Replace the whole selection ("Fill for me", "Start over"). */
  onSelection: (next: Selection) => void;
  /** The sticky bar's action (Check price, or the sign-in link). */
  action: ReactNode;
  ready: boolean;
  /** id of the guidance line, so the disabled "Check price" says why. */
  guidanceId: string;
  /** Shown above the box (the rule card and any banners). */
  intro?: ReactNode;
}

interface Ghost {
  key: string;
  slot: number;
  src: string;
  tile: boolean;
  name: string;
}

export function BoxChoose({ campaign, selection, status, names, problems, locked, onQuantity, onSelection, action, ready, guidanceId, intro }: ChooseProps) {
  const t = useT(boxCopy);
  const capacity = Math.min(status.required, TRAY_SLOTS.length);
  const units = useMemo(() => unitKeys(campaign, selection), [campaign, selection]);
  const byId = useMemo(() => new Map(campaign.eligibleProducts.map((p) => [p.campaignProductId, p])), [campaign]);
  const [slots, setSlots] = useState<Record<string, number>>(() => placeUnits({}, units, capacity));
  const [delays, setDelays] = useState<Record<string, number>>({});
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [lidUp, setLidUp] = useState(false);
  // A selection change places newcomers in the lowest free compartments (a batch drops in one after another) and
  // lets the ones taken out fade from where they were.
  const [seen, setSeen] = useState(units);
  if (seen !== units) {
    setSeen(units);
    const placed = placeUnits(slots, units, capacity);
    const added = units.filter((k) => placed[k] !== undefined && slots[k] === undefined);
    const gone = Object.keys(slots).filter((k) => placed[k] === undefined);
    setSlots(placed);
    if (added.length > 1) setDelays(Object.fromEntries(added.map((k, i) => [k, i * 0.07])));
    else if (added.length) setDelays({});
    if (gone.length) {
      setGhosts((prev) => [
        ...prev,
        ...gone.map((k) => {
          const p = byId.get(k.split('#')[0]);
          const pic = p ? pictureOf(p) : { src: '', tile: true };
          return { key: k, slot: slots[k], ...pic, name: '' };
        }),
      ]);
    }
    if (!ready) setLidUp(false);
  }
  const ghostTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!ghosts.length) return;
    window.clearTimeout(ghostTimer.current);
    ghostTimer.current = window.setTimeout(() => setGhosts([]), 260);
    return () => window.clearTimeout(ghostTimer.current);
  }, [ghosts]);

  const productName = (p: EligibleProduct) => names.product(p.variant.id, p.variant.label);

  function tap(p: EligibleProduct) {
    const q = qtyOf(selection, p);
    if (q > 0 && addBlockReason(campaign, selection, p) !== null) {
      onQuantity(p, q - 1);
      return;
    }
    onQuantity(p, q + 1);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(8);
  }

  /** Taking one unit out of its compartment: the last unit of that product leaves, so swap it into the tapped place. */
  function removeUnit(key: string) {
    const [id, n] = key.split('#');
    const p = byId.get(id);
    if (!p || locked) return;
    const q = qtyOf(selection, p);
    const last = `${id}#${q - 1}`;
    if (key !== last && slots[key] !== undefined && slots[last] !== undefined && Number(n) < q - 1) {
      setSlots((prev) => ({ ...prev, [key]: prev[last], [last]: prev[key] }));
    }
    onQuantity(p, q - 1);
  }

  function fillOrClear() {
    if (locked) return;
    if (status.count >= status.required) onSelection({});
    else onSelection(autoFill(campaign, selection));
  }

  const trayItems: TrayItem[] = [
    ...units
      .filter((k) => slots[k] !== undefined)
      .map((k) => {
        const p = byId.get(k.split('#')[0])!;
        return { key: k, slot: slots[k], ...pictureOf(p), name: productName(p), delay: delays[k] };
      }),
    ...ghosts.map((g) => ({ ...g, leaving: true })),
  ];

  const shops = campaignShops(campaign);
  const perShop = (shop: string) => campaign.eligibleProducts.filter((p) => p.businessId === shop).reduce((n, p) => n + qtyOf(selection, p), 0);
  const problemCount = Object.keys(problems).length;

  let guidance: string;
  if (problemCount > 0) guidance = t('bar.fixMarked');
  else if (status.over > 0) guidance = t('bar.removeSome', { count: status.over });
  else if (status.tooManyShops) guidance = t('bar.tooManyShops', { max: status.maxShops });
  else if (ready) guidance = t('bar.ready');
  else {
    guidance = status.remaining > 0 ? t('bar.addMore', { count: status.remaining }) : '';
    if (status.shopsNeeded > 0) guidance = guidance ? `${guidance} · ${t('bar.moreShops', { count: status.shopsNeeded })}` : t('bar.moreShops', { count: status.shopsNeeded });
  }

  const C = 2 * Math.PI * 22;
  const fraction = status.required > 0 ? Math.min(1, status.count / status.required) : 0;
  const full = status.count >= status.required;

  return (
    <>
      {intro}
      <div className={b.trayDock}>
        <BoxTray
          items={trayItems}
          capacity={capacity}
          closed={ready}
          lidUp={lidUp}
          locked={locked}
          onRemove={removeUnit}
          onLid={() => setLidUp((v) => !v)}
        />
        <div className={b.trayRow}>
          <p className={b.trayCount}>
            <b>{t('tray.count', { count: status.count, required: status.required })}</b>
            <span className={b.trayShops}>
              {Array.from({ length: Math.max(status.maxShops, status.shops.size) }, (_, i) => (
                <i key={i} className={i < status.shops.size ? b.shopDotOn : i < status.minShops ? b.shopDotNeed : undefined} />
              ))}
              {t('tray.shopsDone', { count: status.shops.size })}
            </span>
          </p>
          <button type="button" className={b.trayFill} disabled={locked || (!full && status.count === 0 && campaign.eligibleProducts.length === 0)} onClick={fillOrClear}>
            {full ? t('tray.clear') : t('tray.fill')}
          </button>
        </div>
      </div>

      {shops.map((shop) => {
        const items = campaign.eligibleProducts.filter((p) => p.businessId === shop);
        const secondary = names.shopSecondary(shop);
        const n = perShop(shop);
        return (
          <section key={shop} className={b.shop} aria-label={names.shop(shop)}>
            <div className={b.shopHead}>
              <span className={b.shopName} dir="auto">
                {names.shop(shop) || <span className={u.skeleton} style={{ display: 'inline-block', width: 120, height: 20 }} />}
              </span>
              {secondary && (
                <span className={`${u.arabic} ${b.shopArabic}`} lang="ar">
                  {secondary}
                </span>
              )}
              {n > 0 && <span className={b.shopCount}>{n}</span>}
            </div>
            <ul className={b.flGrid}>
              {items.map((p) => (
                <ProductChip
                  key={p.campaignProductId}
                  campaign={campaign}
                  product={p}
                  selection={selection}
                  name={productName(p)}
                  problem={problems[p.campaignProductId]}
                  locked={locked}
                  onTap={tap}
                />
              ))}
            </ul>
          </section>
        );
      })}

      <div className={b.bar}>
        <span className={`${b.ring} ${ready ? b.ringReady : ''}`} aria-hidden="true">
          <svg width="50" height="50" viewBox="0 0 50 50">
            <circle className={b.ringTrack} cx="25" cy="25" r="22" fill="none" strokeWidth="4" />
            <circle
              className={b.ringValue}
              cx="25"
              cy="25"
              r="22"
              fill="none"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - fraction)}
            />
          </svg>
          <span className={b.ringText}>{t('bar.progress', { count: status.count, required: status.required })}</span>
        </span>
        <span id={guidanceId} className={b.barText}>
          {guidance}
        </span>
        <p className={u.srOnly} aria-live="polite">
          {t('bar.live', { count: status.count, required: status.required, shops: status.shops.size })}
        </p>
        {action}
      </div>
    </>
  );
}
