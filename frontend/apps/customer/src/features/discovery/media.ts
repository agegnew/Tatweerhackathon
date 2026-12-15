// Real merchant photos win over the placeholder photography (core/photos.ts) as soon as a merchant uploads one.
// Only APPROVED media ever reaches public reads, and `url` is absolute, so it is used as `src` as-is.
import type { LocalizedText } from '@/core/format';
import { businessPhoto, photoUrl, productPhoto, type PhotoKey } from '@/core/photos';
import type { Business, Product, PublicMedia } from './data';

type BusinessLike = Pick<Business, 'name'> & { slug?: string; cover?: PublicMedia | null; logo?: PublicMedia | null };

/** Hero/cover image of a business: its approved cover, else (small sizes) its logo, else the placeholder photo. */
export function businessImage(b: BusinessLike | undefined, size: 'sm' | 'lg' = 'lg'): string {
  if (b?.cover?.kind === 'IMAGE') return b.cover.url;
  if (size === 'sm' && b?.logo?.kind === 'IMAGE') return b.logo.url;
  return photoUrl(businessPhoto(b), size);
}

export interface ImageChoice {
  src: string;
  /** Alt text of a real photo; placeholders are decorative (empty alt). */
  alt: LocalizedText | null;
  real: boolean;
}

/** A product's first approved photo, else a placeholder chosen by its name (falling back to the shop's photo). */
export function productImage(p: Pick<Product, 'media'> | undefined, name: string, fallback: PhotoKey, size: 'sm' | 'lg' = 'sm'): ImageChoice {
  const cover = p?.media?.find((m) => m.kind === 'IMAGE');
  if (cover) return { src: cover.url, alt: cover.altText ?? null, real: true };
  return { src: photoUrl(productPhoto(name, fallback), size), alt: null, real: false };
}
