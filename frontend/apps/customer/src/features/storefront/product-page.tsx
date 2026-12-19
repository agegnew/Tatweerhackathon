'use client';

// /products/[productId] (FE-013): one product, no sign-in needed. It names the shop and the option, says the stock in
// plain words, and adds to the same pickup order as the store (with the same "Start a new order?" sheet). The one
// primary action sits in a sticky bar above the tab bar on phones. Never shows sku, version, tax code or raw ids.
import Link from 'next/link';
import { use, useMemo, useState } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ApiError, type Page } from '@/core/api';
import { cart, useCart } from '@/core/cart';
import { hoursSummary } from '@/core/format';
import { businessArabic, businessPhoto } from '@/core/photos';
import { ICON_FLIP_RTL, IconBag, IconCheckCircle, IconChevronRight, IconInfo, IconMinus, IconNavigate, IconPlus, IconShield } from '@/core/ui/icons';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import {
  BackLink,
  businessImage,
  businessName,
  directionsUrl,
  displayAttributes,
  ErrorNote,
  isSoldOut,
  localName,
  lowestPrice,
  maxQuantity,
  OpenState,
  productImage,
  productName,
  Skeletons,
  StickyBar,
  stockState,
  useLocationIndex,
  useToast,
  variantLabel,
  type Branch,
  type Business,
  type Product,
  type Variant,
} from '@/features/discovery';
import { OfferCard, offerCovers, useBusinessOffers, useVariantNames } from '@/features/offers';
import { ReportButton } from '@/features/reports';
import { storefrontCopy } from './copy';
import { useBasketGuard } from './use-basket-guard';
import pr from './product.module.css';

export function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = use(params);
  const t = useT(storefrontCopy);
  const tc = useT();
  const f = useFormat();
  const { locale } = useLocale();
  const res = useApi<{ data: Product }>(`/products/${encodeURIComponent(productId)}`);
  const product = res.data?.data;
  const businessId = product?.businessId ?? null;
  // The product read does not name its shop (backend gap B5): two cached reads after it resolves.
  const biz = useApi<{ data: Business }>(businessId ? `/businesses/${businessId}` : null);
  const branches = useApi<Page<Branch>>(businessId ? `/businesses/${businessId}/branches` : null);
  const shopProducts = useApi<Page<Product>>(businessId ? `/businesses/${businessId}/products?limit=50` : null);
  const offers = useBusinessOffers(businessId, 50);
  const { byBusiness } = useLocationIndex();
  const basket = useCart();
  const { guard, sheet } = useBasketGuard(businessId ?? '');
  const [toast, showToast] = useToast();
  const [picked, setPicked] = useState<{ variantId: string; qty: number } | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);

  const business = biz.data?.data;
  const pinned = businessId ? byBusiness.get(businessId)?.business : undefined;
  const look = business ? { ...business, logo: business.logo ?? pinned?.logo, cover: business.cover ?? pinned?.cover } : pinned;
  const shop = localName(business?.name ?? pinned?.name, locale);
  const shopAr = locale === 'en' ? businessArabic(business ?? pinned) : '';
  const branch = branches.data?.data[0];
  const variants = useMemo(() => product?.variants.filter((v) => v.active) ?? [], [product]);
  const variant: Variant | undefined = variants.find((v) => v.id === chosenId) ?? variants.find((v) => !isSoldOut(v)) ?? variants[0];
  const variantNames = useVariantNames(shopProducts.data?.data);
  const covering = useMemo(
    () => (offers.data?.data ?? []).filter((o) => offerCovers(o, variants.map((v) => v.id))),
    [offers.data, variants],
  );
  const others = useMemo(() => (shopProducts.data?.data ?? []).filter((p) => p.id !== productId && p.variants.some((v) => v.active)).slice(0, 8), [shopProducts.data, productId]);

  if (res.error) {
    const missing = res.error instanceof ApiError && res.error.status === 404;
    return (
      <div className={pr.page}>
        <BackLink href="/" label={t('product.backToMap')} />
        <div className={pr.missing}>
          <h1 className={u.title}>{missing ? t('product.missingTitle') : t('product.failedTitle')}</h1>
          {missing ? <p className={u.muted}>{t('product.missingBody')}</p> : <ErrorNote error={res.error} onRetry={res.reload} />}
          <Link className={`${u.btn} ${u.btnSecondary}`} href="/">
            {t('product.backToMap')}
          </Link>
        </div>
      </div>
    );
  }

  if (!product || !variant) {
    return (
      <div className={pr.page}>
        <BackLink href="/" label={t('product.backGeneric')} />
        <div className={pr.layout} aria-busy="true">
          <div className={`${u.skeleton} ${pr.photo}`} aria-hidden="true" />
          <Skeletons heights={[20, 36, 28, 48]} label={t('product.loading')} radius={12} />
        </div>
      </div>
    );
  }

  const name = localName(product.name, locale);
  const nameAr = locale === 'en' ? product.name.ar : undefined;
  const fallbackPhoto = businessPhoto(business ?? pinned);
  const image = productImage(product, productName(product), fallbackPhoto, 'lg');
  const imageAlt = image.alt ? localName(image.alt, locale) : '';
  const soldOut = isSoldOut(variant);
  const max = maxQuantity(variant);
  const stock = stockState(variant);
  const stockText = stock?.kind === 'soldOut' ? t('stock.soldOut') : stock?.kind === 'few' ? t('stock.few', { count: stock.count }) : stock?.kind === 'inStock' ? t('stock.inStock') : '';
  const mine = basket && basket.businessId === product.businessId ? basket : null;
  const line = mine?.lines.find((l) => l.variantId === variant.id);
  const qty = Math.min(Math.max(picked?.variantId === variant.id ? picked.qty : (line?.quantity ?? 1), 1), Math.max(max, 1));
  const priceChanged = line && line.unitPriceMinor !== variant.priceMinor;
  const canOrder = Boolean(branch && business) && !soldOut;
  // Already in the order with this quantity and price: the primary action becomes "Review order".
  const unchanged = canOrder && line !== undefined && line.quantity === qty && !priceChanged;
  const details = displayAttributes(variant.attributes, product.attributes);
  const label = variantLabel(name, { ...variant, label: demoText(variant.label, locale) }, (unit) => t('perUnit', { unit }));

  const apply = (quantity: number, message: string) => {
    if (!branch || !business) return;
    guard(() => {
      // The order keeps the English names, as checkout and reorder expect.
      cart.setQuantity(
        { businessId: product.businessId, businessName: businessName(business), branchId: branch.id, branchName: branch.name },
        { variantId: variant.id, productName: productName(product), label: variantLabel(productName(product), variant), unitPriceMinor: variant.priceMinor },
        quantity,
      );
      setPicked(null);
      showToast(message);
    });
  };

  const actionLabel = soldOut
    ? t('product.soldOut')
    : line
      ? t('product.update', { price: f.money(variant.priceMinor * qty) })
      : t('product.add', { price: f.money(variant.priceMinor * qty) });

  return (
    <div className={pr.page}>
      <BackLink href={`/businesses/${product.businessId}`} label={shop ? t('product.back', { shop }) : t('product.backGeneric')} />

      <div className={pr.layout}>
        {/* eslint-disable-next-line @next/next/no-img-element -- merchant photo (absolute API URL) or a placeholder */}
        <img className={pr.photo} src={image.src} alt={imageAlt} />

        <div className={pr.main}>
          <Link href={`/businesses/${product.businessId}`} className={pr.shop}>
            {/* eslint-disable-next-line @next/next/no-img-element -- merchant logo or a placeholder */}
            <img className={pr.shopPhoto} src={businessImage(look, 'sm')} alt="" />
            <span className={pr.shopText}>
              <span className={pr.shopName}>
                {shop ? t('product.from', { shop }) : <span className={u.skeleton} style={{ display: 'inline-block', width: 140, height: 16 }} />}
                {shopAr && (
                  <span className={`${u.arabic} ${u.muted}`} lang="ar">
                    {shopAr}
                  </span>
                )}
                {business?.status === 'VERIFIED' && (
                  <span className={pr.verified}>
                    <IconShield size={15} />
                    <span className={u.srOnly}>{t('verified')}</span>
                  </span>
                )}
              </span>
              {branch && <OpenState branch={branch} className={pr.shopOpen} />}
            </span>
            <IconChevronRight size={18} className={ICON_FLIP_RTL} />
          </Link>

          <header className={pr.titleBlock}>
            <h1 className={u.title}>{name}</h1>
            {nameAr && (
              <p className={`${u.arabic} ${pr.arabic}`} lang="ar" dir="rtl">
                {nameAr}
              </p>
            )}
            {label && <p className={`${u.small} ${u.muted}`}>{label}</p>}
          </header>

          <div className={pr.priceRow}>
            <span className={pr.price}>{f.money(variant.priceMinor)}</span>
            {stockText && (
              <span className={pr.stock} data-state={stock?.kind}>
                {stockText}
              </span>
            )}
          </div>

          {variants.length > 1 && (
            <div className={pr.options} role="group" aria-label={t('product.options')}>
              {variants.map((v) => {
                const out = isSoldOut(v);
                return (
                  <button
                    key={v.id}
                    type="button"
                    className={`${u.chip} ${pr.option}`}
                    aria-pressed={v.id === variant.id}
                    disabled={out}
                    onClick={() => {
                      setChosenId(v.id);
                      setPicked(null);
                    }}
                  >
                    <span>{demoText(v.label, locale)}</span>
                    <span className={u.tabular}>{f.money(v.priceMinor)}</span>
                    {out && <span className={pr.optionOut}>{t('stock.soldOut')}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {priceChanged && line && (
            <div className={u.notice} role="status">
              <IconInfo size={18} />
              <span className={pr.noticeBody}>
                {t('product.priceChanged', { now: f.money(variant.priceMinor), was: f.money(line.unitPriceMinor) })}
                <button type="button" className={u.textButton} onClick={() => apply(line.quantity, t('product.updated'))}>
                  {t('product.updatePrice')}
                </button>
              </span>
            </div>
          )}

          <StickyBar>
            <div className={pr.actionBar}>
              {canOrder && (
                <div className={pr.stepper} role="group" aria-label={t('product.quantity')}>
                  <button type="button" aria-label={t('product.fewer')} disabled={qty <= 1} onClick={() => setPicked({ variantId: variant.id, qty: qty - 1 })}>
                    <IconMinus size={18} />
                  </button>
                  <output aria-live="polite">{qty}</output>
                  <button type="button" aria-label={t('product.more')} disabled={qty >= max} onClick={() => setPicked({ variantId: variant.id, qty: qty + 1 })}>
                    <IconPlus size={18} />
                  </button>
                </div>
              )}
              {unchanged ? (
                <Link href="/checkout" className={`${u.btn} ${pr.primary}`}>
                  <IconBag size={18} />
                  {t('product.reviewOrder')}
                </Link>
              ) : (
                <button type="button" className={`${u.btn} ${pr.primary}`} disabled={!canOrder} onClick={() => apply(qty, line ? t('product.updated') : t('product.added'))}>
                  {canOrder || soldOut ? actionLabel : branches.loading || biz.loading ? tc('ui.loading') : t('product.unavailable')}
                </button>
              )}
            </div>
          </StickyBar>
          <p className={u.hint}>{soldOut ? t('product.soldOutHint') : t('product.hint')}</p>

          {line && (
            <p className={pr.inOrder} role="status">
              <IconCheckCircle size={18} />
              {t('product.inOrder', { count: line.quantity })}
            </p>
          )}

          {covering.length > 0 && (
            <section className={pr.section} aria-labelledby="product-offers">
              <h2 id="product-offers" className={u.h3}>
                {t('product.offersFor')}
              </h2>
              {covering.map((o) => (
                <OfferCard key={o.id} offer={o} variantNames={variantNames} shopName={shop} multiple={(offers.data?.data.length ?? 0) > 1} />
              ))}
            </section>
          )}

          {product.description && localName(product.description, locale) && (
            <section className={pr.section} aria-labelledby="product-about">
              <h2 id="product-about" className={u.h3}>
                {t('product.about')}
              </h2>
              <LocalizedText value={product.description} as="p" className={pr.description} />
            </section>
          )}

          {details.length > 0 && (
            <section className={pr.section} aria-labelledby="product-details">
              <h2 id="product-details" className={u.h3}>
                {t('product.details')}
              </h2>
              <dl className={pr.details}>
                {details.map((d) => (
                  <div key={d.key}>
                    <dt>{d.key}</dt>
                    <dd>{d.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {branch && (
            <section className={pr.section} aria-labelledby="product-pickup">
              <h2 id="product-pickup" className={u.h3}>
                {t('product.pickup')}
              </h2>
              <div className={pr.pickup}>
                <span className={pr.pickupText}>
                  <strong>{demoText(branch.name, locale)}</strong>
                  <span className={`${u.small} ${u.muted}`}>{demoText(branch.publicAddress, locale)}</span>
                  <span className={`${u.caption} ${u.muted}`}>{hoursSummary(branch.hours)}</span>
                </span>
                <a className={`${u.btn} ${u.btnSecondary} ${pr.directions}`} href={directionsUrl(branch.coordinates.latitude, branch.coordinates.longitude)} target="_blank" rel="noreferrer">
                  <IconNavigate size={18} />
                  {t('directions')}
                </a>
              </div>
            </section>
          )}
        </div>
      </div>

      {others.length > 0 && (
        <section className={pr.section} aria-labelledby="product-more">
          <h2 id="product-more" className={u.h3}>
            {t('product.moreFrom', { shop })}
          </h2>
          <ul className={pr.more}>
            {others.map((p) => {
              const img = productImage(p, productName(p), fallbackPhoto, 'sm');
              const price = lowestPrice([p]);
              return (
                <li key={p.id}>
                  <Link href={`/products/${p.id}`} className={pr.moreCard}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- merchant photo or a placeholder */}
                    <img src={img.src} alt="" loading="lazy" className={pr.morePhoto} />
                    <span className={pr.moreName}>{localName(p.name, locale)}</span>
                    {price !== undefined && <span className={`${u.small} ${u.tabular}`}>{f.money(price)}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className={pr.report}>
        <ReportButton resourceType="PRODUCT" resourceId={product.id} />
      </div>
      {toast}
      {sheet}
    </div>
  );
}
