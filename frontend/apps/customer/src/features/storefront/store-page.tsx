'use client';

import Link from 'next/link';
import { use, useMemo } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ApiError, type Page } from '@/core/api';
import { cart, cartCount, cartEstimateMinor, useCart } from '@/core/cart';
import { hoursSummary } from '@/core/format';
import { businessArabic, businessPhoto } from '@/core/photos';
import { ICON_FLIP_RTL, IconBag, IconChevronLeft, IconMinus, IconNavigate, IconPlus, IconShield } from '@/core/ui/icons';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import {
  businessImage,
  businessName,
  directionsUrl,
  ErrorNote,
  isSoldOut,
  localName,
  maxQuantity,
  OpenState,
  productImage,
  productName,
  StallUntil,
  stockState,
  useLocationIndex,
  variantLabel,
  type Branch,
  type Business,
  type Product,
  type Variant,
} from '@/features/discovery';
import { FollowButton } from '@/features/following';
import { LiwaMap } from '@/features/map';
import { ShopAwards, StoreSeason } from '@/features/harvest';
import { StoreOffers } from '@/features/offers';
import { StoreLoyalty } from '@/features/passport';
import { ReportButton } from '@/features/reports';
import { RatingFact, StoreReviews, useReviewsVersion } from '@/features/reviews';
import { storefrontCopy } from './copy';
import { AlsoAt, StoreContact, StoreUpdates } from './store-extras';
import { useBasketGuard } from './use-basket-guard';
import st from './store.module.css';

export function StorePage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const t = useT(storefrontCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const reviewsVersion = useReviewsVersion();
  const biz = useApi<{ data: Business }>(`/businesses/${businessId}${reviewsVersion ? `?v=${reviewsVersion}` : ''}`);
  const branches = useApi<Page<Branch>>(`/businesses/${businessId}/branches`);
  const products = useApi<Page<Product>>(`/businesses/${businessId}/products?limit=50`);
  const { region, byBusiness, byBranch } = useLocationIndex();
  const basket = useCart();
  const { guard, sheet } = useBasketGuard(businessId);

  const business = biz.data?.data;
  // The business read has no logo/cover (backend gap B3): the map pin of the same business carries them.
  const pinned = byBusiness.get(businessId)?.business;
  const look = business ? { ...business, logo: business.logo ?? pinned?.logo, cover: business.cover ?? pinned?.cover } : undefined;
  const name = localName(business?.name, locale);
  const ar = locale === 'en' ? businessArabic(business) : '';
  const branch = branches.data?.data[0];
  const mine = basket && basket.businessId === businessId ? basket : null;
  const photo = businessPhoto(business);
  const heroSrc = businessImage(look, 'lg');
  const pinPhoto = businessImage(look, 'sm');
  const pins = useMemo(
    () => (branch ? [{ id: branch.id, lat: branch.coordinates.latitude, lng: branch.coordinates.longitude, title: branch.name, photo: pinPhoto }] : []),
    [branch, pinPhoto],
  );

  if (biz.error) {
    const missing = biz.error instanceof ApiError && biz.error.status === 404;
    return (
      <div className={u.narrow}>
        <h1 className={u.title}>{missing ? t('missingTitle') : t('failedTitle')}</h1>
        {missing ? <p className={u.muted}>{t('missingBody')}</p> : <ErrorNote error={biz.error} onRetry={biz.reload} />}
        <Link className={u.btn} href="/">
          {t('backToMap')}
        </Link>
      </div>
    );
  }

  const quantityOf = (variantId: string) => mine?.lines.find((l) => l.variantId === variantId)?.quantity ?? 0;

  const setQuantity = (p: Product, v: Variant, quantity: number) => {
    if (!branch || !business) return;
    guard(() =>
      cart.setQuantity(
        // The order keeps the English names, as checkout and reorder expect.
        { businessId, businessName: businessName(business), branchId: branch.id, branchName: branch.name },
        { variantId: v.id, productName: productName(p), label: variantLabel(productName(p), v), unitPriceMinor: v.priceMinor },
        quantity,
      ),
    );
  };

  const items = (products.data?.data ?? []).flatMap((p) => p.variants.filter((v) => v.active).map((v) => ({ p, v })));
  const count = cartCount(mine);
  const otherBranches = branches.data?.data.slice(1) ?? [];

  return (
    <div className={st.store}>
      <header className={st.hero}>
        {business ? (
          // eslint-disable-next-line @next/next/no-img-element -- merchant cover or a placeholder photo
          <img className={st.heroPhoto} src={heroSrc} alt="" />
        ) : (
          <span className={`${st.heroPhoto} ${u.skeleton}`} style={{ borderRadius: 0 }} />
        )}
        <Link href="/" className={`${u.iconButton} ${st.back}`} aria-label={t('backToMap')}>
          <IconChevronLeft size={22} className={ICON_FLIP_RTL} />
        </Link>
        {business && <FollowButton businessId={businessId} businessName={name} variant="hero" newsSource="customer-web/store" />}
        <div className={st.heroText}>
          {business?.status === 'VERIFIED' && (
            <span className={st.verified}>
              <IconShield size={15} />
              {t('verified')}
            </span>
          )}
          {business ? <h1 className={st.name}>{name}</h1> : <span className={u.skeleton} style={{ height: 44, width: 'min(260px, 70vw)', opacity: 0.4 }} />}
          {ar && (
            <span className={`${u.arabic} ${st.arabic}`} lang="ar">
              {ar}
            </span>
          )}
          <ShopAwards businessId={businessId} />
        </div>
      </header>

      <div className={st.layout}>
        <div className={st.content}>
          <div className={st.facts}>
            {branch && <OpenState branch={branch} className={st.fact} />}
            {branch && <span className={`${st.fact} ${u.muted}`}>{t('pickupAt', { branch: demoText(branch.name, locale) })}</span>}
            {branch && <StallUntil branch={branch} className={`${st.fact} ${u.muted}`} />}
            <RatingFact businessId={businessId} className={st.fact} />
          </div>
          {business?.description && <LocalizedText value={business.description} as="p" className={`${u.small} ${u.muted}`} />}

          <StoreOffers businessId={businessId} products={products.data?.data} shopName={name} variant="store" />

          <StoreSeason businessId={businessId} />

          <section aria-labelledby="products-title" className={st.section}>
            <div className={u.spread}>
              <h2 id="products-title" className={u.h2}>
                {t('whatTheySell')}
              </h2>
              {products.data && <span className={`${u.caption} ${u.muted}`}>{t('items', { count: items.length })}</span>}
            </div>
            {products.error && <ErrorNote error={products.error} title={t('productsFailed')} onRetry={products.reload} />}
            <ul className={st.grid}>
              {products.loading && [0, 1, 2, 3].map((i) => <li key={i} className={u.skeleton} style={{ aspectRatio: '3 / 4' }} />)}
              {items.map(({ p, v }, i) => {
                const q = quantityOf(v.id);
                const soldOut = isSoldOut(v);
                const pname = localName(p.name, locale);
                const label = variantLabel(pname, { ...v, label: demoText(v.label, locale) }, (unit) => t('perUnit', { unit }));
                const stock = stockState(v);
                const note = stock?.kind === 'soldOut' ? t('stock.soldOut') : stock?.kind === 'few' ? t('stock.few', { count: stock.count }) : '';
                const max = maxQuantity(v);
                const image = productImage(p, productName(p), photo, 'sm');
                const href = `/products/${p.id}`;
                return (
                  <li key={v.id} className={st.product} style={{ animationDelay: `${Math.min(i, 8) * 50}ms` }}>
                    <div className={st.productPhotoWrap}>
                      <Link href={href} tabIndex={-1} aria-hidden="true" className={st.productPhotoLink}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- merchant photo or a placeholder */}
                        <img className={st.productPhoto} src={image.src} alt="" loading="lazy" />
                      </Link>
                      {q > 0 ? (
                        <div className={st.stepper} role="group" aria-label={t('quantityOf', { name: pname })}>
                          <button type="button" aria-label={t('removeOne', { name: pname })} onClick={() => setQuantity(p, v, q - 1)}>
                            <IconMinus size={16} />
                          </button>
                          <output aria-live="polite">{q}</output>
                          <button type="button" aria-label={t('addOneMore', { name: pname })} disabled={q >= max} onClick={() => setQuantity(p, v, q + 1)}>
                            <IconPlus size={16} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className={st.add}
                          disabled={soldOut || !branch}
                          onClick={() => setQuantity(p, v, 1)}
                          aria-label={soldOut ? t('soldOutLabel', { name: pname }) : t('addLabel', { name: pname })}
                        >
                          <IconPlus size={20} />
                        </button>
                      )}
                    </div>
                    <div className={st.productText}>
                      <Link href={href} className={st.productName}>
                        {pname}
                      </Link>
                      {label && <span className={`${u.caption} ${u.muted}`}>{label}</span>}
                      <span className={st.price}>
                        {f.money(v.priceMinor)}
                        {note && <span className={st.stock}>{note}</span>}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {products.data && items.length === 0 && <p className={u.notice}>{t('noProducts')}</p>}
          </section>

          <StoreUpdates businessId={businessId} shopName={name} regionId={business?.regionId ?? region?.id} poster={heroSrc} byBusiness={byBusiness} byBranch={byBranch} />

          {business && <StoreReviews businessId={businessId} businessName={name} />}

          {branch && (
            <section aria-labelledby="pickup-title" className={st.section}>
              <h2 id="pickup-title" className={u.h2}>
                {t('pickupPoint')}
              </h2>
              <div className={st.pickup}>
                <div className={st.miniMap}>
                  <LiwaMap places={pins} interactive={false} label={t('mapOf', { place: demoText(branch.name, locale) })} />
                </div>
                <div className={st.pickupText}>
                  <strong>{demoText(branch.name, locale)}</strong>
                  <span className={`${u.small} ${u.muted}`}>{demoText(branch.publicAddress, locale)}</span>
                  <span className={`${u.small} ${u.muted}`}>{hoursSummary(branch.hours)}</span>
                  <a className={`${u.btn} ${u.btnSecondary} ${st.directions}`} href={directionsUrl(branch.coordinates.latitude, branch.coordinates.longitude)} target="_blank" rel="noreferrer">
                    <IconNavigate size={18} />
                    {t('directions')}
                  </a>
                </div>
              </div>
              <StoreLoyalty businessId={businessId} />
            </section>
          )}

          <AlsoAt branches={otherBranches} />
          <StoreContact contact={business?.publicContact} />

          {business && (
            <div className={st.report}>
              <ReportButton resourceType="BUSINESS" resourceId={businessId} />
            </div>
          )}
        </div>

        <aside className={st.aside} aria-labelledby="order-title">
          <div className={`${u.card} ${u.cardPad}`}>
            <h2 id="order-title" className={u.h3}>
              {t('yourOrder')}
            </h2>
            {mine && mine.lines.length > 0 ? (
              <>
                <ul className={u.lines}>
                  {mine.lines.map((l) => (
                    <li key={l.variantId} className={u.spread}>
                      <span className={u.small}>
                        {l.quantity} × {l.productName}
                      </span>
                      <span className={`${u.small} ${u.tabular}`}>{f.money(l.unitPriceMinor * l.quantity)}</span>
                    </li>
                  ))}
                </ul>
                <div className={u.total}>
                  <span>{t('estimatedTotal')}</span>
                  <span className={u.tabular}>{f.money(cartEstimateMinor(mine))}</span>
                </div>
                <Link className={`${u.btn} ${u.btnBlock}`} href="/checkout">
                  {t('checkout')}
                </Link>
                <span className={u.hint}>{t('confirmHint')}</span>
              </>
            ) : (
              <p className={`${u.small} ${u.muted}`}>{t('orderEmpty')}</p>
            )}
          </div>
        </aside>
      </div>

      {count > 0 && (
        <div className={st.orderBar} data-floating-bar>
          <span className={st.orderBarText}>
            <IconBag size={20} />
            <span>
              <strong>{t('items', { count })}</strong>
              <span className={st.orderBarTotal}>{f.money(cartEstimateMinor(mine))}</span>
            </span>
          </span>
          <Link className={`${u.btn} ${st.orderBarButton}`} href="/checkout">
            {t('reviewOrder')}
          </Link>
        </div>
      )}
      {sheet}
    </div>
  );
}
