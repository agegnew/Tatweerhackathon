'use client';

// The "choose" step of the Liwa Box builder: the rule card (always above the list), a shop filter, the eligible items
// per shop with add/remove and the reason any add is blocked, and the sticky progress bar with the one primary action.
import Link from 'next/link';
import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { photoUrl, productPhoto } from '@/core/photos';
import { IconCalendar, IconCheck, IconMinus, IconPin, IconPlus, IconShield, IconStore, IconBag } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { boxArtFor, boxArtSrc, placeItems } from './box-art';
import { BoxStage, flyToBox, type BoxStageHandle, type StageItem } from './box-stage';
import { boxCopy, type BoxT } from './copy';
import { campaignShops, localName, type BoxNames } from './data';
import { addBlockReason, qtyOf, type BlockReason, type BoxStatus } from './rules';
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
  const operator = plan.operatorName ?? '';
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
          {plan.customerInstructions}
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

interface ItemCardProps {
  campaign: Campaign;
  product: EligibleProduct;
  selection: Selection;
  names: BoxNames;
  problem?: ItemProblem;
  locked: boolean;
  onQuantity: (p: EligibleProduct, quantity: number) => void;
  /** Adding one: the card's picture flies into the box. */
  onAdd: (p: EligibleProduct, quantity: number, picture: HTMLImageElement | null) => void;
}

function ItemCard({ campaign, product: p, selection, names, problem, locked, onQuantity, onAdd }: ItemCardProps) {
  const picture = useRef<HTMLImageElement>(null);
  const art = boxArtFor(p.variant.label);
  const t = useT(boxCopy);
  const f = useFormat();
  const id = useId().replace(/:/g, '');
  const q = qtyOf(selection, p);
  const name = names.product(p.variant.id, p.variant.label);
  const block = addBlockReason(campaign, selection, p);
  const stepper = p.maximumPerBox > 1 && q > 0;
  const reasonId = `${id}-reason`;
  const showReason = !problem && block && (q === 0 || stepper) && !locked;
  return (
    <li className={`${b.item} ${q > 0 ? b.itemChosen : ''} ${q === 0 && block ? b.itemBlocked : ''}`}>
      <div className={b.itemPhotoWrap}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a 3D cutout of the product, or a placeholder photo */}
        <img
          ref={picture}
          className={`${b.itemPhoto} ${art ? b.itemArt : ''}`}
          src={art ? boxArtSrc(art) : photoUrl(productPhoto(p.variant.label, 'dunes'), 'sm')}
          alt=""
          loading="lazy"
          draggable={false}
        />
        {stepper ? (
          <div className={b.stepper} role="group" aria-label={t('choose.quantityOf', { name })}>
            <button type="button" aria-label={t('choose.removeOne', { name })} disabled={locked} onClick={() => onQuantity(p, q - 1)}>
              <IconMinus size={16} />
            </button>
            <output aria-live="polite">{q}</output>
            <button
              type="button"
              aria-label={t('choose.addOne', { name })}
              aria-describedby={block ? reasonId : undefined}
              disabled={locked || block !== null}
              onClick={() => onAdd(p, q + 1, picture.current)}
            >
              <IconPlus size={16} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={b.add}
            aria-pressed={q > 0}
            aria-label={q > 0 ? t('choose.remove', { name }) : t('choose.add', { name })}
            aria-describedby={q === 0 && block ? reasonId : undefined}
            disabled={locked || (q === 0 && block !== null)}
            onClick={() => (q > 0 ? onQuantity(p, 0) : onAdd(p, 1, picture.current))}
          >
            {q > 0 ? <IconCheck size={20} /> : <IconPlus size={20} />}
          </button>
        )}
      </div>
      <div className={b.itemText}>
        <span className={b.itemName} dir="auto">
          {name}
        </span>
        <span className={b.itemPrice}>{t('choose.shopPrice', { price: f.money(p.variant.priceMinor) })}</span>
        {q > 0 && !stepper && !problem && <span className={`${b.reason} ${u.green}`}>{t('choose.added')}</span>}
        {showReason && (
          <span id={reasonId} className={b.reason}>
            {reasonText(t, block)}
          </span>
        )}
        {!showReason && q === 0 && block && (
          <span id={reasonId} className={u.srOnly}>
            {reasonText(t, block)}
          </span>
        )}
      </div>
      {problem && q > 0 && (
        <div className={b.problem} role="status">
          <span>{problemText(t, problem)}</span>
          <button type="button" className={b.problemAction} onClick={() => onQuantity(p, 0)}>
            {t('choose.removeIt')}
          </button>
        </div>
      )}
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
  /** The sticky bar's action (Check price, or the sign-in link). */
  action: ReactNode;
  ready: boolean;
  /** id of the guidance line, so the disabled "Check price" says why. */
  guidanceId: string;
  /** Shown under the box (the rule card and any banners). */
  intro?: ReactNode;
}

export function BoxChoose({ campaign, selection, status, names, problems, locked, onQuantity, action, ready, guidanceId, intro }: ChooseProps) {
  const t = useT(boxCopy);
  const stage = useRef<BoxStageHandle>(null);
  const miniStage = useRef<BoxStageHandle>(null);
  const [mainVisible, setMainVisible] = useState(true);
  const onMainVisible = useCallback((v: boolean) => setMainVisible(v), []);
  const ring = useRef<HTMLSpanElement>(null);
  const chosenIds = useMemo(
    () => campaign.eligibleProducts.filter((p) => qtyOf(selection, p) > 0).map((p) => p.campaignProductId),
    [campaign, selection],
  );
  const [slots, setSlots] = useState<Record<string, number>>(() => placeItems({}, chosenIds));
  const [flying, setFlying] = useState<ReadonlySet<string>>(new Set());
  const [landed, setLanded] = useState<ReadonlySet<string>>(new Set());
  // Choices made elsewhere (a reload, another tab) take their places without a flight; places already taken stay put.
  const [seenIds, setSeenIds] = useState(chosenIds);
  if (seenIds !== chosenIds) {
    setSeenIds(chosenIds);
    setSlots((prev) => placeItems(prev, chosenIds));
  }

  function addWithFlight(p: EligibleProduct, quantity: number, picture: HTMLImageElement | null) {
    const id = p.campaignProductId;
    const wasIn = chosenIds.includes(id);
    const placed = placeItems(slots, wasIn ? chosenIds : [...chosenIds, id]);
    onQuantity(p, quantity);
    if (wasIn || placed[id] === undefined || !picture) return;
    setSlots(placed);
    const art = boxArtFor(p.variant.label);
    const spot = stage.current?.spotFor(placed[id], art) ?? miniStage.current?.spotFor(placed[id], art) ?? null;
    const bar = ring.current?.getBoundingClientRect();
    if (!spot && !bar) return;
    setFlying((prev) => new Set(prev).add(id));
    flyToBox(picture, spot ? { spot } : { bar: bar! }, () => {
      setFlying((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (spot) {
        setLanded((prev) => new Set(prev).add(id));
        window.setTimeout(() => setLanded((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        }), 500);
      }
    });
  }

  const stageItems: StageItem[] = chosenIds
    .filter((id) => slots[id] !== undefined)
    .map((id) => {
      const p = campaign.eligibleProducts.find((e) => e.campaignProductId === id)!;
      return {
        id,
        art: boxArtFor(p.variant.label),
        fallback: photoUrl(productPhoto(p.variant.label, 'dunes'), 'sm'),
        slot: slots[id],
        flying: flying.has(id),
        landed: landed.has(id),
      };
    });
  const [filter, setFilter] = useState<string | null>(null);
  const shops = campaignShops(campaign);
  const perShop = (shop: string) => campaign.eligibleProducts.filter((p) => p.businessId === shop).reduce((n, p) => n + qtyOf(selection, p), 0);
  const visible = filter ? shops.filter((s) => s === filter) : shops;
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

  return (
    <>
      <BoxStage ref={stage} items={stageItems} closed={ready} onVisible={onMainVisible} />
      {intro}
      <div className={`${b.filters} ${b.filterRow}`}>
        <div className={u.chips} role="group" aria-label={t('choose.shopFilter')}>
          <button type="button" className={`${u.chip} ${b.chip}`} aria-pressed={filter === null} onClick={() => setFilter(null)}>
            {t('choose.allShops')}
          </button>
          {shops.map((shop) => (
            <button key={shop} type="button" className={`${u.chip} ${b.chip}`} aria-pressed={filter === shop} onClick={() => setFilter(filter === shop ? null : shop)}>
              <span dir="auto">{names.shop(shop) || '…'}</span>
              <span className={b.chipCount}>{perShop(shop)}</span>
            </button>
          ))}
        </div>
        <BoxStage ref={miniStage} items={stageItems} closed={ready} mini hidden={mainVisible} />
      </div>

      {visible.map((shop) => {
        const items = campaign.eligibleProducts.filter((p) => p.businessId === shop);
        const secondary = names.shopSecondary(shop);
        return (
          <section key={shop} className={b.shop} aria-label={names.shop(shop)}>
            <div className={b.shopHead}>
              <Link className={b.shopLink} href={`/businesses/${shop}`} aria-label={t('choose.viewShop', { name: names.shop(shop) })}>
                <span className={b.shopName} dir="auto">
                  {names.shop(shop) || <span className={u.skeleton} style={{ display: 'inline-block', width: 120, height: 20 }} />}
                </span>
                {secondary && (
                  <span className={`${u.arabic} ${b.shopArabic}`} lang="ar">
                    {secondary}
                  </span>
                )}
              </Link>
            </div>
            <ul className={b.grid}>
              {items.map((p) => (
                <ItemCard
                  key={p.campaignProductId}
                  campaign={campaign}
                  product={p}
                  selection={selection}
                  names={names}
                  problem={problems[p.campaignProductId]}
                  locked={locked}
                  onQuantity={onQuantity}
                  onAdd={addWithFlight}
                />
              ))}
            </ul>
          </section>
        );
      })}

      <div className={b.bar}>
        <span ref={ring} className={`${b.ring} ${ready ? b.ringReady : ''}`} aria-hidden="true">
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
