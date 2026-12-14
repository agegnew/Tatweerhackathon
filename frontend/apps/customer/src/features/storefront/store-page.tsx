'use client';

import Link from 'next/link';
import { use, useMemo } from 'react';
import { ApiError, errorMessage, type Page } from '@/core/api';
import { cart, cartCount, cartEstimateMinor, useCart } from '@/core/cart';
import { closesToday, hoursSummary, money, text } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl, productPhoto } from '@/core/photos';
import { IconBag, IconChevronLeft, IconMinus, IconNavigate, IconPlus, IconShield } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { businessName, directionsUrl, productName, type Branch, type Business, type Product, type Variant } from '@/features/discovery';
import { LiwaMap } from '@/features/map';
import st from './store.module.css';

function stockNote(v: Variant): string {
  if (v.availableQuantity === null || v.availableQuantity === undefined) return '';
  if (v.availableQuantity <= 0) return 'Sold out';
  if (v.availableQuantity < 10) return `Only ${v.availableQuantity} left`;
  return '';
}

function variantLabel(product: string, v: Variant): string {
  const unit = v.unit && v.unit !== 'item' ? ` per ${v.unit}` : '';
  return product.toLowerCase().includes(v.label.toLowerCase()) ? unit.trim() : `${v.label}${unit}`;
}

export function StorePage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const biz = useApi<{ data: Business }>(`/businesses/${businessId}`);
  const branches = useApi<Page<Branch>>(`/businesses/${businessId}/branches`);
  const products = useApi<Page<Product>>(`/businesses/${businessId}/products?limit=50`);
  const basket = useCart();

  const business = biz.data?.data;
  const name = businessName(business);
  const ar = businessArabic(business);
  const branch = branches.data?.data[0];
  const mine = basket && basket.businessId === businessId ? basket : null;
  const photo = businessPhoto(business);
  const until = closesToday(branch?.hours);
  const pins = useMemo(
    () => (branch ? [{ id: branch.id, lat: branch.coordinates.latitude, lng: branch.coordinates.longitude, title: branch.name, photo: photoUrl(photo, 'sm') }] : []),
    [branch, photo],
  );

  if (biz.error) {
    const missing = biz.error instanceof ApiError && biz.error.status === 404;
    return (
      <div className={u.narrow}>
        <h1 className={u.title}>{missing ? 'This business is not on Liwa' : 'This store could not be loaded'}</h1>
        <p className={u.muted}>{missing ? 'It may have moved or is no longer verified.' : errorMessage(biz.error)}</p>
        <Link className={u.btn} href="/">
          Back to the map
        </Link>
      </div>
    );
  }

  const quantityOf = (variantId: string) => mine?.lines.find((l) => l.variantId === variantId)?.quantity ?? 0;

  const setQuantity = (p: Product, v: Variant, quantity: number) => {
    if (!branch || !business) return;
    if (basket && basket.businessId !== businessId && basket.lines.length > 0) {
      const ok = window.confirm(`Your order from ${basket.businessName} will be replaced with this one. Continue?`);
      if (!ok) return;
    }
    cart.setQuantity(
      { businessId, businessName: name, branchId: branch.id, branchName: branch.name },
      { variantId: v.id, productName: productName(p), label: variantLabel(productName(p), v), unitPriceMinor: v.priceMinor },
      quantity,
    );
  };

  const items = (products.data?.data ?? []).flatMap((p) => p.variants.filter((v) => v.active).map((v) => ({ p, v })));
  const count = cartCount(mine);

  return (
    <div className={st.store}>
      <header className={st.hero}>
        {business ? (
          // eslint-disable-next-line @next/next/no-img-element -- placeholder photo until the merchant uploads their own
          <img className={st.heroPhoto} src={photoUrl(photo)} alt="" />
        ) : (
          <span className={`${st.heroPhoto} ${u.skeleton}`} style={{ borderRadius: 0 }} />
        )}
        <Link href="/" className={`${u.iconButton} ${st.back}`} aria-label="Back to the map">
          <IconChevronLeft size={22} />
        </Link>
        <div className={st.heroText}>
          {business?.status === 'VERIFIED' && (
            <span className={st.verified}>
              <IconShield size={15} />
              Verified family business
            </span>
          )}
          {business ? <h1 className={st.name}>{name}</h1> : <span className={u.skeleton} style={{ height: 44, width: 260, opacity: 0.4 }} />}
          {ar && (
            <span className={`${u.arabic} ${st.arabic}`} lang="ar">
              {ar}
            </span>
          )}
        </div>
      </header>

      <div className={st.layout}>
        <div className={st.content}>
          <div className={st.facts}>
            {branch && (
              <span className={st.fact}>
                <span className={branch.isOpenNow === false ? u.closedDot : u.openDot} />
                {branch.isOpenNow === false ? 'Closed now' : until ? `Open until ${until}` : 'Open now'}
              </span>
            )}
            {branch && <span className={`${st.fact} ${u.muted}`}>Pickup at {branch.name}</span>}
          </div>
          {business?.description && <p className={`${u.small} ${u.muted}`}>{text(business.description)}</p>}

          <section aria-labelledby="products-title" className={st.section}>
            <div className={u.spread}>
              <h2 id="products-title" className={u.h2}>
                What they sell
              </h2>
              {products.data && <span className={`${u.caption} ${u.muted}`}>{items.length} items</span>}
            </div>
            {products.error && <p className={u.error}>{errorMessage(products.error)}</p>}
            <ul className={st.grid}>
              {products.loading && [0, 1, 2, 3].map((i) => <li key={i} className={u.skeleton} style={{ aspectRatio: '3 / 4' }} />)}
              {items.map(({ p, v }, i) => {
                const q = quantityOf(v.id);
                const soldOut = v.availableQuantity !== null && v.availableQuantity !== undefined && v.availableQuantity <= 0;
                const pname = productName(p);
                const label = variantLabel(pname, v);
                const note = stockNote(v);
                const max = v.availableQuantity ?? Infinity;
                return (
                  <li key={v.id} className={st.product} style={{ animationDelay: `${i * 50}ms` }}>
                    <div className={st.productPhotoWrap}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until the merchant uploads their own */}
                      <img className={st.productPhoto} src={photoUrl(productPhoto(pname, photo), 'sm')} alt="" loading="lazy" />
                      {q > 0 ? (
                        <div className={st.stepper} role="group" aria-label={`Quantity of ${pname}`}>
                          <button type="button" aria-label={`Remove one ${pname}`} onClick={() => setQuantity(p, v, q - 1)}>
                            <IconMinus size={16} />
                          </button>
                          <output aria-live="polite">{q}</output>
                          <button type="button" aria-label={`Add one more ${pname}`} disabled={q >= max} onClick={() => setQuantity(p, v, q + 1)}>
                            <IconPlus size={16} />
                          </button>
                        </div>
                      ) : (
                        <button type="button" className={st.add} disabled={soldOut || !branch} onClick={() => setQuantity(p, v, 1)} aria-label={soldOut ? `${pname} is sold out` : `Add ${pname} to your order`}>
                          <IconPlus size={20} />
                        </button>
                      )}
                    </div>
                    <div className={st.productText}>
                      <span className={st.productName}>{pname}</span>
                      {label && <span className={`${u.caption} ${u.muted}`}>{label}</span>}
                      <span className={st.price}>
                        {money(v.priceMinor)}
                        {note && <span className={st.stock}>{note}</span>}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {products.data && items.length === 0 && <p className={u.notice}>This business has not listed products yet. Visit the stall to see what is on offer.</p>}
          </section>

          {branch && (
            <section aria-labelledby="pickup-title" className={st.section}>
              <h2 id="pickup-title" className={u.h2}>
                Pickup point
              </h2>
              <div className={st.pickup}>
                <div className={st.miniMap}>
                  <LiwaMap places={pins} interactive={false} label={`Map of ${branch.name}`} />
                </div>
                <div className={st.pickupText}>
                  <strong>{branch.name}</strong>
                  <span className={`${u.small} ${u.muted}`}>{branch.publicAddress}</span>
                  <span className={`${u.small} ${u.muted}`}>{hoursSummary(branch.hours)}</span>
                  <a className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`} href={directionsUrl(branch.coordinates.latitude, branch.coordinates.longitude)} target="_blank" rel="noreferrer" style={{ justifySelf: 'start', marginTop: '0.5rem' }}>
                    <IconNavigate size={16} />
                    Directions
                  </a>
                </div>
              </div>
            </section>
          )}
        </div>

        <aside className={st.aside} aria-labelledby="order-title">
          <div className={`${u.card} ${u.cardPad}`}>
            <h2 id="order-title" className={u.h3}>
              Your order
            </h2>
            {mine && mine.lines.length > 0 ? (
              <>
                <ul className={u.lines}>
                  {mine.lines.map((l) => (
                    <li key={l.variantId} className={u.spread}>
                      <span className={u.small}>
                        {l.quantity} × {l.productName}
                      </span>
                      <span className={`${u.small} ${u.tabular}`}>{money(l.unitPriceMinor * l.quantity)}</span>
                    </li>
                  ))}
                </ul>
                <div className={u.total}>
                  <span>Estimated total</span>
                  <span className={u.tabular}>{money(cartEstimateMinor(mine))}</span>
                </div>
                <Link className={`${u.btn} ${u.btnBlock}`} href="/checkout">
                  Check out for pickup
                </Link>
                <span className={u.hint}>The merchant confirms the price when you place the order.</span>
              </>
            ) : (
              <p className={`${u.small} ${u.muted}`}>Add what you would like, then collect it at the pickup point. Every purchase stamps your Liwa passport.</p>
            )}
          </div>
        </aside>
      </div>

      {count > 0 && (
        <div className={st.orderBar}>
          <span className={st.orderBarText}>
            <IconBag size={20} />
            <span>
              <strong>
                {count} {count === 1 ? 'item' : 'items'}
              </strong>
              <span className={st.orderBarTotal}>{money(cartEstimateMinor(mine))}</span>
            </span>
          </span>
          <Link className={`${u.btn} ${st.orderBarButton}`} href="/checkout">
            Review order
          </Link>
        </div>
      )}
    </div>
  );
}
