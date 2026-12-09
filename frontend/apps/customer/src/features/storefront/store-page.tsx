'use client';

import Link from 'next/link';
import { use, useMemo } from 'react';
import { ApiError, errorMessage, type Page } from '@/core/api';
import { cart, cartEstimateMinor, useCart } from '@/core/cart';
import { hoursSummary, initial, money, text, toneFor } from '@/core/format';
import s from '@/core/ui/site.module.css';
import { useApi } from '@/core/use-api';
import { businessName, LiwaMap, type Branch, type Business, type Product, type Variant } from '@/features/discovery';

function stockNote(v: Variant): string {
  if (v.availableQuantity === null || v.availableQuantity === undefined) return '';
  if (v.availableQuantity <= 0) return 'Sold out';
  if (v.availableQuantity < 10) return `Only ${v.availableQuantity} left`;
  return 'In stock';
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
  const branch = branches.data?.data[0];
  const mine = basket && basket.businessId === businessId ? basket : null;
  const pins = useMemo(
    () =>
      branch
        ? [{ id: branch.id, lat: branch.coordinates.latitude, lng: branch.coordinates.longitude, title: branch.name, meta: branch.publicAddress, letter: initial(name) }]
        : [],
    [branch, name],
  );

  if (biz.error) {
    const missing = biz.error instanceof ApiError && biz.error.status === 404;
    return (
      <div className={s.wrap}>
        <div className={s.narrow}>
          <h1 className={s.h1}>{missing ? 'This business is not on Liwa' : 'This store could not be loaded'}</h1>
          <p className={s.muted}>{missing ? 'It may have moved or is no longer verified.' : errorMessage(biz.error)}</p>
          <p>
            <Link className={s.btn} href="/explore">
              Explore other businesses
            </Link>
          </p>
        </div>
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
      { variantId: v.id, productName: text(p.name), label: variantLabel(text(p.name), v), unitPriceMinor: v.priceMinor },
      quantity,
    );
  };

  return (
    <div className={s.wrap}>
      <nav className={s.crumbs} aria-label="Breadcrumb">
        <Link href="/explore">Explore</Link>
        <span aria-hidden="true">/</span>
        <span>{name || 'Store'}</span>
      </nav>

      <header className={s.storeHead}>
        <div className={`${s.tile} ${s.storeTile}`} style={{ backgroundColor: toneFor(businessId) }} aria-hidden="true">
          {name ? initial(name) : ''}
        </div>
        <div style={{ display: 'grid', gap: '0.4rem' }}>
          {business ? <h1 className={s.h1}>{name}</h1> : <div className={s.skeleton} style={{ height: 44, maxWidth: 360 }} />}
          {business?.status === 'VERIFIED' && <span className={s.verified}>Verified by the Liwa community team</span>}
          {business?.description && <p className={s.muted} style={{ margin: 0 }}>{text(business.description)}</p>}
        </div>
      </header>

      <div className={s.storeGrid}>
        <section aria-labelledby="products-title">
          <h2 id="products-title" className={s.h2} style={{ marginBottom: '0.5rem' }}>
            Products
          </h2>
          {products.error && <p className={s.error}>{errorMessage(products.error)}</p>}
          {products.loading && [0, 1, 2].map((i) => <div key={i} className={s.skeleton} style={{ height: 96, marginTop: '1rem' }} />)}
          <ul className={s.products}>
            {products.data?.data.flatMap((p) =>
              p.variants
                .filter((v) => v.active)
                .map((v) => {
                  const q = quantityOf(v.id);
                  const soldOut = v.availableQuantity !== null && v.availableQuantity !== undefined && v.availableQuantity <= 0;
                  const label = variantLabel(text(p.name), v);
                  return (
                    <li key={v.id} className={s.product}>
                      <div className={`${s.tile} ${s.productTile}`} style={{ backgroundColor: toneFor(p.id) }} aria-hidden="true">
                        {initial(text(p.name))}
                      </div>
                      <div style={{ display: 'grid', gap: '0.15rem' }}>
                        <span className={s.productName}>{text(p.name)}</span>
                        {label && <span className={`${s.small} ${s.muted}`}>{label}</span>}
                        <span>
                          <span className={s.price}>{money(v.priceMinor)}</span>
                          {stockNote(v) && <span className={`${s.small} ${s.muted}`}>, {stockNote(v).toLowerCase()}</span>}
                        </span>
                      </div>
                      {q > 0 ? (
                        <div className={s.stepper} role="group" aria-label={`Quantity of ${text(p.name)}`}>
                          <button type="button" aria-label="Remove one" onClick={() => setQuantity(p, v, q - 1)}>
                            −
                          </button>
                          <output aria-live="polite">{q}</output>
                          <button
                            type="button"
                            aria-label="Add one more"
                            disabled={v.availableQuantity !== null && v.availableQuantity !== undefined && q >= v.availableQuantity}
                            onClick={() => setQuantity(p, v, q + 1)}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button type="button" className={`${s.btn} ${s.btnGhost} ${s.btnSmall}`} disabled={soldOut || !branch} onClick={() => setQuantity(p, v, 1)}>
                          {soldOut ? 'Sold out' : 'Add to order'}
                        </button>
                      )}
                    </li>
                  );
                }),
            )}
          </ul>
          {products.data && products.data.data.length === 0 && <p className={s.muted}>This business has not listed products yet. Visit the stall to see what is on offer.</p>}
        </section>

        <aside className={s.aside}>
          <section className={s.panel} aria-labelledby="order-title">
            <h2 id="order-title" className={s.h3}>
              Your order
            </h2>
            {mine && mine.lines.length > 0 ? (
              <>
                <ul className={s.lines}>
                  {mine.lines.map((l) => (
                    <li key={l.variantId}>
                      <span>
                        {l.quantity} × {l.productName}
                      </span>
                      <span>{money(l.unitPriceMinor * l.quantity)}</span>
                    </li>
                  ))}
                </ul>
                <div className={s.total}>
                  <span>Estimated total</span>
                  <span>{money(cartEstimateMinor(mine))}</span>
                </div>
                <Link className={`${s.btn} ${s.btnBlock}`} href="/checkout">
                  Check out for pickup
                </Link>
                <span className={s.hint}>The merchant’s price is confirmed when you place the order.</span>
              </>
            ) : (
              <p className={s.muted} style={{ margin: 0 }}>
                Add products to order ahead and collect them at the pickup point.
              </p>
            )}
          </section>

          {branch && (
            <section className={s.panel} aria-labelledby="pickup-title">
              <h2 id="pickup-title" className={s.h3}>
                Pickup point
              </h2>
              <div className={s.miniMap}>
                <LiwaMap pins={pins} maxZoom={15} />
              </div>
              <div style={{ display: 'grid', gap: '0.2rem' }}>
                <strong>{branch.name}</strong>
                <span className={s.muted}>{branch.publicAddress}</span>
                <span className={s.muted}>{hoursSummary(branch.hours)}</span>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
