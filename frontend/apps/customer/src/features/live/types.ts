// Live Liwa post as `GET /v1/feed` returns it (post-projection.ts). Only PUBLISHED posts inside their window reach the
// public feed. `business` (id, name, slug) and `GET /v1/posts/{id}` are planned backend additions (A2/A3): optional.
import type { LocalizedText } from '@/core/format';
import type { PublicMedia } from '@/features/discovery';

export type PostKind = 'VIDEO' | 'PRODUCT' | 'LIVE_OFFER' | 'ANNOUNCEMENT';

export interface PostBusiness {
  id: string;
  name: LocalizedText;
  slug?: string;
}

export interface Post {
  id: string;
  businessId: string;
  branchId?: string;
  kind: PostKind;
  title: LocalizedText;
  body?: LocalizedText;
  mediaId?: string;
  offerId?: string;
  productId?: string;
  startsAt: string;
  /** Publishing requires it; still optional here, and never invented when missing. */
  endsAt?: string;
  status: 'PUBLISHED' | 'DRAFT' | 'HIDDEN' | 'EXPIRED';
  media?: PublicMedia;
  business?: PostBusiness;
}
