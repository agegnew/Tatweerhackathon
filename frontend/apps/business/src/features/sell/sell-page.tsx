'use client';

// /business/[businessId]/sell (biz-sell §2.1, FE-014): pick items for the branch → server total → open the sale (QR).
// Phone: big tiles, tap = +1, qty badge = stepper sheet, sticky ink bar with a labelled estimate, review in a bottom
// sheet. Desktop: catalog left, basket + server review in a sticky right column. Never sends a price.
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Branch, Checkout } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { useNow } from '@liwa/utils/hooks';
import {
  Banner,
  Button,
  ButtonLink,
  EmptyState,
  ErrorState,
  InitialTile,
  LoadingArea,
  MoneyText,
  QuantityStepper,
  SearchField,
  Sheet,
  Skeleton,
  toast,
  useIsDesktop,
} from '@liwa/ui';
import { ICON_FLIP_RTL, IconBag, IconChevronDown, IconChevronRight, IconStore } from '@liwa/ui/icons';
import { api, errorCode, errorStatus, isApiError, isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import { useCategoryLabel } from '@/core/labels';
import { useQuery } from '@/core/query';
import { NoAccess } from '@/core/shell/no-access';
import { useActionErrorText } from '@/features/orders';
import { sellCopy } from './copy';
import { ReviewPanel } from './review-panel';
import { pushRecentSale, readBasket, readRecentSales, writeBasket, writeSale, type RecentSale, type StoredBasket } from './sale-storage';
import { basketAdd, basketSet, estimateMinor, itemCount, MAX_LINES, MAX_QTY, sellableBranches, type Tile } from './sell-model';
import { useDraft } from './use-draft';
import { useSellData } from './use-sell-data';
import p from '@/core/page.module.css';
import s from './sell.module.css';

const EMPTY: StoredBasket = { branchId: null, offerId: null, lines: [] };

export function SellPage() {
  const biz = useBusiness();
  if (!biz.can('checkout.create')) return <NoAccess kind="section" section="sell" />;
  return <SellComposer />;
}

function SellComposer() {
  const t = useT(sellCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const { businessId } = biz;
  const router = useRouter();
  const params = useSearchParams();
  const desktop = useIsDesktop();
  const categoryLabel = useCategoryLabel();
  const errText = useActionErrorText();

  // Branch dates are coarse (days): the minute is precise enough and keeps the list stable between ticks.
  const nowTick = useNow();
  const minute = nowTick === null ? null : Math.floor(nowTick / 60_000);
  const branches = useMemo(() => sellableBranches(biz.branches, minute === null ? null : minute * 60_000), [biz.branches, minute]);
  const [basket, setBasket] = useState<StoredBasket>(() => readBasket(businessId) ?? EMPTY);
  const branchId = useMemo(() => {
    const ids = new Set(branches.map((b) => b.id));
    if (basket.branchId && ids.has(basket.branchId)) return basket.branchId;
    if (biz.activeBranchId && ids.has(biz.activeBranchId)) return biz.activeBranchId;
    return branches[0]?.id ?? null;
  }, [branches, basket.branchId, biz.activeBranchId]);
  const branch = branches.find((b) => b.id === branchId) ?? null;

  useEffect(() => {
    writeBasket(businessId, { ...basket, branchId });
  }, [businessId, basket, branchId]);

  const data = useSellData(branchId);
  const draftApi = useDraft();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [qtyTile, setQtyTile] = useState<Tile | null>(null);
  const [branchSheet, setBranchSheet] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [reviewError, setReviewError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [recent] = useState<RecentSale[]>(() => readRecentSales(businessId));

  const tilesById = useMemo(() => new Map((data.tiles ?? []).map((tile) => [tile.variantId, tile])), [data.tiles]);
  const priceOf = useMemo(() => new Map((data.tiles ?? []).map((tile) => [tile.variantId, tile.priceMinor])), [data.tiles]);
  const nameOf = useCallback(
    (variantId: string) => {
      const tile = tilesById.get(variantId);
      if (!tile) return undefined;
      const name = pickText(tile.name, locale).text;
      return tile.variantLabel ? `${name} · ${tile.variantLabel}` : name;
    },
    [tilesById, locale],
  );
  const availableOf = useCallback((variantId: string) => (data.stock ? (data.stock.get(variantId) ?? 0) : undefined), [data.stock]);

  const lines = basket.lines;
  const count = itemCount(lines);
  const estimate = estimateMinor(lines, priceOf);
  const fresh = draftApi.isFresh(basket, branchId);
  const canSell = biz.isVerified && !!branch;

  const categories = useMemo(() => [...new Set((data.tiles ?? []).map((tile) => tile.category))].filter(Boolean), [data.tiles]);
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return (data.tiles ?? []).filter((tile) => {
      if (category && tile.category !== category) return false;
      if (!q) return true;
      return [tile.name.en, tile.name.ar, tile.sku, tile.variantLabel].some((v) => v?.toLocaleLowerCase().includes(q));
    });
  }, [data.tiles, query, category]);

  const changeBasket = useCallback((next: (b: StoredBasket) => StoredBasket) => {
    setBasket(next);
    setNotice(null);
    setReviewError(null);
  }, []);

  function add(tile: Tile) {
    const available = availableOf(tile.variantId);
    const current = lines.find((l) => l.variantId === tile.variantId)?.quantity ?? 0;
    if (current === 0 && lines.length >= MAX_LINES) return setHint(t('limit'));
    if (available !== undefined && current >= available) return setHint(t('maxQty', { count: available }));
    setHint(null);
    changeBasket((b) => ({ ...b, lines: basketAdd(b.lines, tile.variantId, available) }));
  }

  function setQty(variantId: string, quantity: number) {
    changeBasket((b) => ({ ...b, lines: basketSet(b.lines, variantId, quantity, availableOf(variantId)) }));
  }

  function chooseBranch(id: string) {
    setBranchSheet(false);
    if (id === branchId) return;
    biz.setActiveBranchId(id);
    changeBasket((b) => ({ ...b, branchId: id }));
  }

  /** Server quote for `b` (defaults to the current basket). Handles the item/offer errors in place. */
  async function runQuote(b: StoredBasket = basket, force = false): Promise<Checkout | null> {
    if (!branchId || b.lines.length === 0) return null;
    setPricing(true);
    setReviewError(null);
    try {
      return await draftApi.quote(b, branchId, force);
    } catch (err) {
      return handleSellError(err, b);
    } finally {
      setPricing(false);
    }
  }

  /** Fix what can be fixed (drop an ended offer, clamp stock, re-quote a price) and explain it in plain words. */
  async function handleSellError(err: unknown, b: StoredBasket): Promise<Checkout | null> {
    const code = errorCode(err);
    const details = isApiError(err) ? err.details : [];
    if (code === 'INELIGIBLE' && b.offerId && (details[0]?.field === 'offerId' || details[0]?.field === undefined)) {
      const nb = { ...b, offerId: null };
      setBasket(nb);
      setNotice(`${errText(err) ?? ''} ${t('offerRemoved')}`.trim());
      return runQuote(nb);
    }
    if (code === 'VARIANT_UNAVAILABLE' && typeof details[0]?.variantId === 'string') {
      const id = details[0].variantId;
      setBasket((x) => ({ ...x, lines: x.lines.filter((l) => l.variantId !== id) }));
      setReviewError(err);
      return null;
    }
    if (code === 'STOCK_CHANGED') {
      let nextLines = b.lines;
      for (const d of details) {
        if (typeof d.variantId === 'string' && typeof d.available === 'number') nextLines = basketSet(nextLines, d.variantId, d.available);
      }
      setBasket((x) => ({ ...x, lines: nextLines }));
      data.reloadStock();
      setReviewError(err);
      setNotice(t('stockClamped'));
      return null;
    }
    if (code === 'PRICE_CHANGED') {
      draftApi.invalidate();
      setNotice(t('requoted'));
      try {
        return await draftApi.quote(b, branchId!, true);
      } catch (again) {
        setReviewError(again);
        return null;
      }
    }
    setReviewError(err);
    return null;
  }

  async function review() {
    setReviewOpen(true);
    await runQuote();
  }

  async function showQr() {
    const d = fresh && draftApi.draft ? draftApi.draft : await runQuote();
    if (!d || !branchId) return;
    setOpening(true);
    setReviewError(null);
    try {
      const opened = await draftApi.open(d);
      const id = opened.checkout.id;
      writeSale(id, { checkoutUrl: opened.checkoutUrl, qrExpiresAt: opened.qrExpiresAt, openedVersion: opened.checkout.version });
      pushRecentSale(businessId, { checkoutId: id, at: new Date().toISOString(), totalMinor: opened.checkout.money.totalMinor });
      draftApi.discard(null);
      setBasket({ branchId, offerId: null, lines: [] });
      setReviewOpen(false);
      router.push(`/${businessId}/sell/${id}`);
    } catch (err) {
      const code = errorCode(err);
      if (code === 'CHECKOUT_STATE_CONFLICT') {
        try {
          const fresh = await draftApi.refetch(d.id);
          if (fresh.status === 'OPEN' || fresh.status === 'PAYMENT_PENDING') {
            toast.info(t('alreadyOpen'));
            draftApi.discard(null);
            setBasket({ branchId, offerId: null, lines: [] });
            router.push(`/${businessId}/sell/${fresh.id}`);
            return;
          }
          draftApi.discard(null);
        } catch {
          // Fall through to the message.
        }
        setReviewError(err);
      } else if (errorStatus(err) === 412) {
        await draftApi.refetch(d.id).catch(() => undefined);
        setReviewError(err);
      } else {
        await handleSellError(err, basket);
      }
    } finally {
      setOpening(false);
    }
  }

  function clearSale() {
    draftApi.discard('Cleared before showing QR');
    setBasket({ branchId, offerId: null, lines: [] });
    setReviewOpen(false);
    setNotice(null);
    setReviewError(null);
    toast.info(t('cleared'));
  }

  // "Start again with the same items" lands here with ?review=1 and a rebuilt basket.
  const autoReview = useRef(false);
  useEffect(() => {
    if (autoReview.current || params.get('review') !== '1' || !canSell || basket.lines.length === 0) return;
    autoReview.current = true;
    router.replace(`/${businessId}/sell`, { scroll: false });
    void review();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page can sell
  }, [canSell, params]);

  // Sales waiting for payment on any device (backend addition B2; quietly absent on older servers).
  const open = useQuery<Checkout[]>(`${businessId}|sell-open|${branchId ?? ''}`, async (signal) => {
    const res = await api.get<{ data: Checkout[] }>(`/businesses/${businessId}/checkouts`, {
      signal,
      quiet: true,
      query: { status: 'OPEN,PAYMENT_PENDING', branchId: branchId ?? undefined, limit: 5 },
    });
    return res.data;
  });

  if (data.catalogError && isForbidden(data.catalogError)) return <NoAccess kind="section" section="sell" />;

  if (branches.length === 0) {
    return (
      <div className={s.page}>
        <h1 className={s.title}>{t('title')}</h1>
        <EmptyState
          icon={<IconStore size={26} />}
          title={t('noBranchTitle')}
          body={t('noBranchBody')}
          action={biz.canSee('branches') ? <ButtonLink href={`/${businessId}/branches`}>{t('manageBranches')}</ButtonLink> : undefined}
        />
      </div>
    );
  }

  const offers = data.offers;
  const reviewButtons = (
    <div className={s.reviewActions}>
      <Button variant="primary" size="l" block loading={opening} disabled={pricing || !fresh} onClick={() => void showQr()}>
        {t('showQr', { amount: f.money(fresh && draftApi.draft ? draftApi.draft.money.totalMinor : estimate) })}
      </Button>
      {!desktop && (
        <Button variant="secondary" size="m" block onClick={() => setReviewOpen(false)}>
          {t('editItems')}
        </Button>
      )}
      <Button variant="ghost" size="s" className={s.textButton} onClick={clearSale}>
        {t('clear')}
      </Button>
    </div>
  );

  const reviewPanel = (
    <ReviewPanel draft={draftApi.draft} fresh={fresh} pricing={pricing} error={reviewError} notice={notice} errorContext={{ itemName: nameOf }} />
  );

  return (
    <div className={s.page} data-action-bar="">
      <div className={s.head}>
        <h1 className={s.title}>{t('title')}</h1>
        <BranchButton branch={branch} many={branches.length > 1} onOpen={() => setBranchSheet(true)} />
      </div>

      {!biz.isVerified && <Banner tone="pending">{t('notVerified')}</Banner>}

      <div className={s.columns}>
        <div className={s.main}>
          <SearchField label={t('search')} placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" autoComplete="off" />
          {categories.length > 1 && (
            <div className={s.chips} role="group" aria-label={t('categories')}>
              <button type="button" className={s.chip} aria-pressed={category === null} onClick={() => setCategory(null)}>
                {t('all')}
              </button>
              {categories.map((c) => (
                <button key={c} type="button" className={s.chip} aria-pressed={category === c} onClick={() => setCategory(c)}>
                  {categoryLabel(c)}
                </button>
              ))}
            </div>
          )}
          {offers.length > 0 && canSell && (
            <div className={s.chips} role="group" aria-label={t('offers')}>
              <button type="button" className={s.chip} aria-pressed={!basket.offerId} onClick={() => changeBasket((b) => ({ ...b, offerId: null }))}>
                {t('noOffer')}
              </button>
              {offers.map((o) => (
                <button key={o.id} type="button" className={s.chip} aria-pressed={basket.offerId === o.id} onClick={() => changeBasket((b) => ({ ...b, offerId: o.id }))}>
                  {/* An offer named only in English reads "10% off everything", not "off everything 10%", in Arabic. */}
                  <bdi>{pickText(o.title, locale).text}</bdi>
                </button>
              ))}
            </div>
          )}
          {data.stockError ? <ErrorState error={data.stockError} title={t('stockFailed')} onRetry={data.reloadStock} /> : null}
          {hint && (
            <p className={p.muted} role="status">
              {hint}
            </p>
          )}

          <LoadingArea loading={data.catalogLoading} label={t('loading')} fallback={<TileSkeleton />}>
            {data.catalogError && !data.tiles ? (
              <ErrorState error={data.catalogError} title={t('loadFailed')} onRetry={data.reloadCatalog} />
            ) : (data.tiles?.length ?? 0) === 0 ? (
              <EmptyState
                icon={<IconBag size={26} />}
                title={t('emptyTitle')}
                body={biz.can('products.write') ? t('emptyOwner') : t('emptyAsk')}
                action={biz.can('products.write') ? <ButtonLink href={`/${businessId}/catalog`}>{t('openCatalog')}</ButtonLink> : undefined}
              />
            ) : shown.length === 0 ? (
              <p className={p.muted}>{t('noResults', { query: query.trim() })}</p>
            ) : (
              <ul className={s.grid}>
                {shown.map((tile) => (
                  <ProductTile
                    key={tile.variantId}
                    tile={tile}
                    name={pickText(tile.name, locale).text}
                    quantity={lines.find((l) => l.variantId === tile.variantId)?.quantity ?? 0}
                    available={availableOf(tile.variantId)}
                    disabled={!canSell}
                    onAdd={() => add(tile)}
                    onQty={() => setQtyTile(tile)}
                  />
                ))}
              </ul>
            )}
          </LoadingArea>

          <RecentSales recent={recent} open={open.data} businessId={businessId} />
        </div>

        {desktop && canSell && (
          <aside className={s.side} aria-label={t('basketTitle')}>
            <section className={s.card}>
              <h2 className={s.cardTitle}>{t('basketTitle')}</h2>
              {lines.length === 0 ? (
                <p className={s.muted}>{t('basketEmpty')}</p>
              ) : (
                <ul className={s.basketLines}>
                  {lines.map((l) => (
                    <li key={l.variantId} className={s.basketLine}>
                      <span className={s.basketName} dir="auto">
                        {nameOf(l.variantId) ?? '…'}
                      </span>
                      <QuantityStepper
                        value={l.quantity}
                        min={0}
                        max={Math.min(MAX_QTY, availableOf(l.variantId) ?? MAX_QTY)}
                        name={nameOf(l.variantId)}
                        onChange={(q) => setQty(l.variantId, q)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {lines.length > 0 && (
                <p className={s.muted}>
                  {t('items', { count })} · {t('estimate', { amount: f.money(estimate) })}
                </p>
              )}
              {lines.length > 0 && !fresh && !pricing && (
                <Button variant="primary" size="l" block onClick={() => void review()}>
                  {t('review')}
                </Button>
              )}
              {lines.length > 0 && (reviewOpen || fresh || pricing || !!reviewError || !!notice) && (
                <>
                  {reviewPanel}
                  {fresh && reviewButtons}
                </>
              )}
            </section>
          </aside>
        )}
      </div>

      {!desktop && canSell && (
        <div className={s.bar}>
          <span className={s.barText} aria-live="polite">
            <span className={s.barCount}>{lines.length === 0 ? t('basketEmpty') : t('items', { count })}</span>
            {lines.length > 0 && <span className={s.barAmount}>{t('estimate', { amount: f.money(estimate) })}</span>}
          </span>
          <Button variant="secondary" size="m" disabled={lines.length === 0} onClick={() => void review()}>
            {t('review')}
          </Button>
        </div>
      )}

      {!desktop && (
        <Sheet
          open={reviewOpen}
          onClose={() => setReviewOpen(false)}
          title={t('reviewTitle')}
          variant="bottom"
          size="m"
          dismissible={!opening}
          footer={reviewButtons}
        >
          {reviewPanel}
        </Sheet>
      )}

      <Sheet open={qtyTile !== null} onClose={() => setQtyTile(null)} title={qtyTile ? (nameOf(qtyTile.variantId) ?? t('qtyTitle')) : t('qtyTitle')} description={t('qtyTitle')} variant="bottom" size="s"
        footer={
          <Button variant="primary" size="l" block onClick={() => setQtyTile(null)}>
            {t('done')}
          </Button>
        }
      >
        {qtyTile && (
          <div className={s.qtySheet}>
            <QuantityStepper
              value={lines.find((l) => l.variantId === qtyTile.variantId)?.quantity ?? 0}
              min={0}
              max={Math.min(MAX_QTY, availableOf(qtyTile.variantId) ?? MAX_QTY)}
              name={nameOf(qtyTile.variantId)}
              variant="ink"
              onChange={(q) => setQty(qtyTile.variantId, q)}
            />
            <Button
              variant="ghost"
              size="s"
              onClick={() => {
                setQty(qtyTile.variantId, 0);
                setQtyTile(null);
              }}
            >
              {t('remove')}
            </Button>
          </div>
        )}
      </Sheet>

      <Sheet open={branchSheet} onClose={() => setBranchSheet(false)} title={t('chooseBranch')} variant="bottom" size="s">
        <div className={s.radioList} role="radiogroup" aria-label={t('chooseBranch')}>
          {branches.map((b) => (
            <label key={b.id} className={s.radioRow}>
              <input type="radio" name="sell-branch" checked={b.id === branchId} onChange={() => chooseBranch(b.id)} />
              <span dir="auto">{b.name}</span>
              <OpenPill branch={b} />
            </label>
          ))}
        </div>
      </Sheet>
    </div>
  );
}

function OpenPill({ branch }: { branch: Pick<Branch, 'isOpenNow'> }) {
  const t = useT(sellCopy);
  if (branch.isOpenNow === undefined) return null;
  return branch.isOpenNow ? (
    <span className={s.pill} data-tone="green">
      {t('openNow')}
    </span>
  ) : (
    <span className={s.pill}>{t('closedNow')}</span>
  );
}

function BranchButton({ branch, many, onOpen }: { branch: Branch | null; many: boolean; onOpen: () => void }) {
  const t = useT(sellCopy);
  if (!branch) return null;
  const content = (
    <>
      <IconStore size={18} aria-hidden="true" />
      <span className={s.branchName} dir="auto">
        {branch.name}
      </span>
      {branch.isOpenNow === false && <span className={s.pill}>{t('closedNow')}</span>}
      {many && <IconChevronDown size={16} aria-hidden="true" />}
    </>
  );
  return many ? (
    <button type="button" className={s.branchButton} onClick={onOpen} aria-label={`${t('sellingAt')} ${branch.name}`} aria-haspopup="dialog">
      {content}
    </button>
  ) : (
    <span className={s.branchButton} data-static="" aria-label={`${t('sellingAt')} ${branch.name}`}>
      {content}
    </span>
  );
}

function ProductTile({
  tile,
  name,
  quantity,
  available,
  disabled,
  onAdd,
  onQty,
}: {
  tile: Tile;
  name: string;
  quantity: number;
  available: number | undefined;
  disabled: boolean;
  onAdd: () => void;
  onQty: () => void;
}) {
  const t = useT(sellCopy);
  const soldOut = available === 0;
  return (
    <li className={s.tileWrap}>
      <button
        type="button"
        className={s.tile}
        data-in={quantity > 0 ? '' : undefined}
        disabled={disabled || soldOut}
        onClick={onAdd}
        aria-label={`${t('addOne', { name })}${tile.variantLabel ? ` · ${tile.variantLabel}` : ''}`}
      >
        {tile.imageUrl ? (
          // Merchant photo (public derivative from the API), plain <img> as in the catalog.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={s.tileMedia} src={tile.imageUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <InitialTile id={tile.productId} name={tile.name.en} size={48} />
        )}
        <span className={s.tileName} dir="auto">
          {name}
          {tile.variantLabel && <span className={s.tileVariant}>{tile.variantLabel}</span>}
        </span>
        <span className={s.tileFoot}>
          <span className={s.price}>
            <MoneyText minor={tile.priceMinor} />
          </span>
          {available !== undefined && (
            <span className={s.stock} data-low={available > 0 && available <= 5 ? '' : undefined}>
              {soldOut ? t('soldOut') : t('left', { count: available })}
            </span>
          )}
        </span>
      </button>
      {quantity > 0 && !disabled && (
        <button type="button" className={s.qtyBadge} onClick={onQty} aria-label={t('changeQty', { name })}>
          {quantity}
        </button>
      )}
    </li>
  );
}

function TileSkeleton() {
  return (
    <div className={s.skeletonGrid} aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} height={132} radius={20} />
      ))}
    </div>
  );
}

function RecentSales({ recent, open, businessId }: { recent: RecentSale[]; open: Checkout[] | undefined; businessId: string }) {
  const t = useT(sellCopy);
  const f = useFormat();
  const openIds = new Set((open ?? []).map((c) => c.id));
  const local = recent.filter((r) => !openIds.has(r.checkoutId));
  if ((open?.length ?? 0) === 0 && local.length === 0) return null;
  return (
    <>
      {open && open.length > 0 && (
        <section className={p.stackTight} aria-labelledby="open-sales">
          <h2 id="open-sales" className={p.sectionTitle}>
            {t('openSales')}
          </h2>
          <ul className={s.rows}>
            {open.map((c) => (
              <li key={c.id}>
                <Link href={`/${businessId}/sell/${c.id}`} className={s.row}>
                  <span className={s.rowText}>
                    <span className={s.price}>
                      <MoneyText minor={c.money.totalMinor} />
                    </span>
                    <span className={s.muted}>{t('items', { count: c.lines.reduce((n, l) => n + l.quantity, 0) })}</span>
                  </span>
                  <IconChevronRight size={18} className={`${s.chevron} ${ICON_FLIP_RTL}`} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {local.length > 0 && (
        <section className={p.stackTight} aria-labelledby="recent-sales">
          <h2 id="recent-sales" className={p.sectionTitle}>
            {t('recent')}
          </h2>
          <ul className={s.rows}>
            {local.map((r) => (
              <li key={r.checkoutId}>
                <Link href={`/${businessId}/sell/${r.checkoutId}`} className={s.row}>
                  <span className={s.rowText}>
                    <span>{t('recentAt', { time: f.time(r.at), amount: f.money(r.totalMinor) })}</span>
                  </span>
                  <IconChevronRight size={18} className={`${s.chevron} ${ICON_FLIP_RTL}`} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
