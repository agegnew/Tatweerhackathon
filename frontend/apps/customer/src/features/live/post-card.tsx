'use client';

// One Live Liwa post. It always names the merchant and the end time (UAE), keeps prices, offer terms and directions as
// text (never only inside a video), and never shows view counts, likes or "live" numbers.
//   PostCard: the full card on /feed.   PostRow: a compact tappable row (the store's "Latest from {shop}").
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { businessArabic, businessPhoto, photoUrl, type PhotoKey } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconMegaphone, IconNavigate, IconStore, IconTag } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import {
  businessImage,
  directionsUrl,
  discoveryCopy,
  localName,
  lowestPrice,
  OpenState,
  productImage,
  stockState,
  untilParts,
  weekdayDate,
  type Branch,
  type Business,
  type Product,
} from '@/features/discovery';
import { useOfferText, useVariantNames, type Offer } from '@/features/offers';
import { liveCopy } from './copy';
import { PostMedia } from './post-media';
import type { Post, PostKind } from './types';
import l from './live.module.css';

/** "until 4:45 PM today" / "until tomorrow, 9:00 PM" / "until Thu 31 Dec" (UAE time). Empty without an end. */
export function useUntilLabel(): (endsAt: string | undefined, now: number | null) => string {
  const t = useT(liveCopy);
  const { locale } = useLocale();
  return (endsAt, now) => {
    if (!endsAt) return '';
    if (now === null) return t('until.later', { date: weekdayDate(endsAt, locale) });
    const until = untilParts(endsAt, now, locale);
    if (until.kind === 'later') return t('until.later', { date: until.date });
    return until.kind === 'today' ? t('until.today', { time: until.time }) : t('until.tomorrow', { time: until.time });
  };
}

function KindIcon({ kind, size = 16 }: { kind: PostKind; size?: number }) {
  if (kind === 'LIVE_OFFER') return <IconTag size={size} />;
  if (kind === 'PRODUCT') return <IconStore size={size} />;
  return <IconMegaphone size={size} />;
}

/** Who posted: the business as the map knows it, the post's own embed, or the fallback fetch. */
export type Merchant = Pick<Business, 'id' | 'name'> & Partial<Pick<Business, 'slug' | 'logo' | 'cover'>>;

function ProductRow({ product, fallbackPhoto }: { product: Product | null | undefined; fallbackPhoto: PhotoKey }) {
  const t = useT(liveCopy);
  const f = useFormat();
  const { locale } = useLocale();
  if (product === undefined) return <div className={u.skeleton} style={{ height: 68, borderRadius: 16 }} aria-hidden="true" />;
  if (product === null) return null;
  const name = localName(product.name, locale);
  const price = lowestPrice([product]);
  const variants = product.variants.filter((v) => v.active);
  const stock = variants.length === 1 ? stockState(variants[0]) : null;
  const image = productImage(product, localName(product.name, 'en'), fallbackPhoto, 'sm');
  return (
    <Link href={`/products/${product.id}`} className={l.linkRow}>
      {/* eslint-disable-next-line @next/next/no-img-element -- merchant media or a small placeholder photo */}
      <img className={l.linkThumb} src={image.src} alt="" loading="lazy" />
      <span className={l.linkText}>
        <span className={l.linkTitle}>{name}</span>
        <span className={l.linkMeta}>
          {price !== undefined && <span className={u.tabular}>{f.money(price)}</span>}
          {stock?.kind === 'soldOut' && <span className={l.stock}>{t('stock.soldOut')}</span>}
          {stock?.kind === 'few' && <span className={l.stock}>{t('stock.few', { count: stock.count })}</span>}
        </span>
      </span>
      <IconChevronRight size={18} className={ICON_FLIP_RTL} />
    </Link>
  );
}

function OfferRow({
  offerId,
  offers,
  catalog,
  shopName,
}: {
  offerId: string;
  offers: Offer[] | null | undefined;
  catalog: Product[] | null | undefined;
  shopName: string;
}) {
  const t = useT(liveCopy);
  const words = useOfferText();
  const variantNames = useVariantNames(catalog ?? undefined);
  if (offers === undefined) return <div className={u.skeleton} style={{ height: 60, borderRadius: 16 }} aria-hidden="true" />;
  const offer = offers?.find((o) => o.id === offerId);
  if (!offer) {
    // The offer may start later or have just ended: never infer terms from the post's title.
    return (
      <p className={l.offerRow}>
        <IconTag size={18} />
        <span>{t('askAtStall')}</span>
      </p>
    );
  }
  const text = words(offer, { variantNames, shopName, multiple: (offers?.length ?? 0) > 1 });
  return (
    <div className={l.offerRow}>
      <IconTag size={18} />
      <span className={l.offerText}>
        <strong>{text.benefit ?? <LocalizedText value={offer.title} />}</strong>
        {text.conditions.length > 0 && <span className={l.offerSmall}>{text.conditions.join(' · ')}</span>}
        <span className={l.offerSmall}>{text.until}</span>
      </span>
    </div>
  );
}

export interface PostCardProps {
  post: Post;
  /** undefined while the merchant is being looked up; null when it cannot be found. */
  merchant: Merchant | null | undefined;
  branch: Branch | undefined;
  product?: Product | null;
  offers?: Offer[] | null;
  catalog?: Product[] | null;
  now: number | null;
  highlight?: boolean;
  /** cust-social's ReportButton for this post, once that feature is mounted. */
  report?: ReactNode;
}

export function PostCard({ post, merchant, branch, product, offers, catalog, now, highlight, report }: PostCardProps) {
  const t = useT(liveCopy);
  const td = useT(discoveryCopy);
  const { locale } = useLocale();
  const until = useUntilLabel()(post.endsAt, now);
  const shop = merchant ? localName(merchant.name, locale) : '';
  const arabic = merchant && locale === 'en' ? businessArabic(merchant) : '';
  const fallbackPhoto = businessPhoto(merchant ?? undefined);
  const titleId = `post-${post.id}-title`;

  return (
    <article id={`post-${post.id}`} className={l.card} data-highlight={highlight || undefined} aria-labelledby={titleId}>
      {merchant === undefined ? (
        <div className={l.merchant} aria-hidden="true">
          <span className={`${l.merchantPhoto} ${u.skeleton}`} />
          <span className={u.skeleton} style={{ height: 18, width: 160 }} />
        </div>
      ) : merchant === null ? (
        <div className={l.merchant}>
          <span className={l.merchantIcon} aria-hidden="true">
            <IconStore size={20} />
          </span>
          <span className={l.merchantName}>{td('aLiwaBusiness')}</span>
        </div>
      ) : (
        <Link href={`/businesses/${post.businessId}`} className={l.merchant}>
          {/* eslint-disable-next-line @next/next/no-img-element -- merchant logo/cover or a placeholder photo */}
          <img className={l.merchantPhoto} src={businessImage(merchant, 'sm')} alt="" loading="lazy" />
          <span className={l.merchantText}>
            <span className={l.merchantName}>
              {shop}
              {arabic && (
                <span className={`${u.arabic} ${l.merchantArabic}`} lang="ar">
                  {arabic}
                </span>
              )}
            </span>
            {branch && <OpenState branch={branch} className={l.merchantOpen} />}
          </span>
        </Link>
      )}

      <div className={l.meta}>
        <span className={`${u.pill} ${post.kind === 'LIVE_OFFER' ? u.pillGreen : ''}`}>
          <KindIcon kind={post.kind} size={14} />
          {t(`tag.${post.kind}`)}
        </span>
        {until && <span className={l.until}>{until}</span>}
      </div>

      <h3 id={titleId} className={l.title}>
        <LocalizedText value={post.title} />
      </h3>

      {post.media && <PostMedia media={post.media} poster={photoUrl(fallbackPhoto)} />}

      {post.body && <LocalizedText value={post.body} as="p" className={l.body} />}

      {post.productId && <ProductRow product={product} fallbackPhoto={fallbackPhoto} />}
      {post.offerId && <OfferRow offerId={post.offerId} offers={offers} catalog={catalog} shopName={shop} />}

      <div className={l.actions}>
        {merchant !== null && (
          <Link href={`/businesses/${post.businessId}`} className={`${u.btn} ${l.actionButton}`}>
            {t('visitStore')}
          </Link>
        )}
        {branch && (
          <a
            className={`${u.btn} ${u.btnSecondary} ${l.actionButton}`}
            href={directionsUrl(branch.coordinates.latitude, branch.coordinates.longitude)}
            target="_blank"
            rel="noreferrer"
            aria-label={shop ? t('directionsTo', { shop }) : undefined}
          >
            <IconNavigate size={18} />
            {t('directions')}
          </a>
        )}
        {report && <span className={l.report}>{report}</span>}
      </div>
    </article>
  );
}

/** A compact, fully tappable row for a post that opens it on Live Liwa. */
export function PostRow({ post, now, poster }: { post: Post; now: number | null; poster: string }) {
  const t = useT(liveCopy);
  const until = useUntilLabel()(post.endsAt, now);
  return (
    <Link href={`/feed?post=${post.id}`} className={l.postRow}>
      {post.media ? (
        <PostMedia media={post.media} poster={poster} compact />
      ) : (
        <span className={l.rowIcon} aria-hidden="true">
          <KindIcon kind={post.kind} size={20} />
        </span>
      )}
      <span className={l.linkText}>
        <span className={l.rowMeta}>
          {t(`tag.${post.kind}`)}
          {until && ` · ${until}`}
        </span>
        <LocalizedText value={post.title} className={l.linkTitle} />
      </span>
      <IconChevronRight size={18} className={ICON_FLIP_RTL} />
    </Link>
  );
}
