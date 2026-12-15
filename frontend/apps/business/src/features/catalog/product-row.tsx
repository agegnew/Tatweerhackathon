'use client';

// One product in the list: a full-width tappable row (photo or initial tile, name in both languages, status, stock,
// what's missing, price, chevron). Status is words + colour + mark, never colour alone.
import Link from 'next/link';
import { InitialTile, MoneyText, StatusChip, type Tone } from '@liwa/ui';
import { ICON_FLIP_RTL, IconAlert, IconChevronRight } from '@liwa/ui/icons';
import { priceRange, productStock, productWarnings, stockLevel, type CatalogProduct, type ProductStatus, type StockRow } from './model';
import { useCatalogT, useProductName } from './labels';
import c from './catalog.module.css';

export const STATUS_TONE: Record<ProductStatus, Tone> = { DRAFT: 'neutral', ACTIVE: 'success', ARCHIVED: 'ended' };

export function ProductStatusChip({ status, size = 's' }: { status: ProductStatus; size?: 's' | 'm' }) {
  const t = useCatalogT();
  return <StatusChip tone={STATUS_TONE[status]} label={t(`status.${status}`)} size={size} />;
}

export function ProductRow({
  product,
  href,
  stock,
  branchIds,
}: {
  product: CatalogProduct;
  href: string;
  /** Stock rows in scope, or undefined without inventory.read / while loading. */
  stock: readonly StockRow[] | undefined;
  /** Branches to sum (null = every branch in scope). */
  branchIds: readonly string[] | null;
}) {
  const t = useCatalogT();
  const nameOf = useProductName();
  const name = nameOf(product);
  const cover = product.media.find((m) => m.kind === 'IMAGE');
  const range = priceRange(product);
  const warnings = productWarnings(product);
  const hidden = product.moderation?.hidden === true;
  const sellable = product.status !== 'ARCHIVED' && product.variants.some((v) => v.active !== false);
  const s = stock && sellable ? productStock(product, stock, branchIds) : null;
  const level = s ? stockLevel(s.available) : null;

  return (
    <li>
      <Link href={href} className={c.row}>
        <span className={c.rowMedia} aria-hidden="true">
          {cover ? (
            // Merchant photo (public derivative from the API), plain <img> as in the customer app.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={c.rowImg} src={cover.url} alt="" loading="lazy" decoding="async" />
          ) : (
            <InitialTile id={product.id} name={product.name.en} size={64} />
          )}
        </span>
        <span className={c.rowBody}>
          <span className={c.rowName} lang={name.lang} dir="auto">
            {name.text}
          </span>
          {name.other && (
            <span className={c.rowOther} lang={name.otherLang} dir="auto">
              {name.other}
            </span>
          )}
          <span className={c.rowChips}>
            <ProductStatusChip status={product.status} />
            {hidden && <StatusChip tone="danger" label={t('hiddenByLiwa')} size="s" />}
            {s && level === 'out' && <StatusChip tone="danger" label={t('stock.soldOut')} size="s" />}
            {s && level === 'low' && <StatusChip tone="pending" label={t('stock.low', { n: s.available })} size="s" />}
            {s && level === 'ok' && (
              <span className={c.rowStock}>
                {t('stock.available', { n: s.available })}
                {s.reserved > 0 ? ` · ${t('stock.held', { n: s.reserved })}` : ''}
              </span>
            )}
            {s && level !== 'ok' && s.reserved > 0 && <span className={c.rowStock}>{t('stock.held', { n: s.reserved })}</span>}
          </span>
          {warnings.length > 0 && (
            <span className={c.rowWarn}>
              <IconAlert size={14} aria-hidden="true" />
              {warnings.map((w) => t(`warn.${w}`)).join(' · ')}
            </span>
          )}
        </span>
        <span className={c.rowEnd}>
          {range ? (
            <span className={c.rowPrice}>
              <MoneyText minor={range.min} />
              {range.max !== range.min && (
                <>
                  {' – '}
                  <MoneyText minor={range.max} />
                </>
              )}
            </span>
          ) : (
            <span className={c.rowNoPrice}>{t('noPrice')}</span>
          )}
          <IconChevronRight size={18} className={`${ICON_FLIP_RTL} ${c.rowChevron}`} aria-hidden="true" />
        </span>
      </Link>
    </li>
  );
}
