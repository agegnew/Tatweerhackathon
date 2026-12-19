// Typed calls of the catalog area (biz-catalog §3), checked against the local API. Lists are read in full
// (limit 100, following page.nextCursor): the API has no filters, search is client-side.
import type { AiDraft, Page, Variant } from '@liwa/api-client';
import { api } from '@/core/api';
import type { CatalogProduct, StockRow } from './model';

const biz = (businessId: string) => `/businesses/${encodeURIComponent(businessId)}`;
const MAX_PAGES = 50;

async function readAll<T>(path: string, signal: AbortSignal, query: Record<string, string | number | undefined> = {}): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const res: Page<T> = await api.get<Page<T>>(path, { signal, query: { ...query, limit: 100, cursor: cursor ?? undefined } });
    out.push(...res.data);
    cursor = res.page?.nextCursor ?? null;
    if (!cursor) break;
  }
  return out;
}

/** Every product of the business (DRAFT, ACTIVE, ARCHIVED, inactive options), newest first. products.read */
export function fetchCatalog(businessId: string, signal: AbortSignal): Promise<CatalogProduct[]> {
  return readAll<CatalogProduct>(`${biz(businessId)}/catalog`, signal);
}

/** One managed product (404 when it is not this business's). products.read */
export async function fetchProduct(businessId: string, productId: string, signal?: AbortSignal): Promise<CatalogProduct> {
  return (await api.get<{ data: CatalogProduct }>(`${biz(businessId)}/catalog/${encodeURIComponent(productId)}`, { signal })).data;
}

/** Stock balances in the member's branch scope (one branch with `branchId`). inventory.read */
export function fetchStock(businessId: string, branchId: string | null, signal: AbortSignal): Promise<StockRow[]> {
  return readAll<StockRow>(`${biz(businessId)}/inventory`, signal, { branchId: branchId ?? undefined });
}

export async function createProduct(businessId: string, body: Record<string, unknown>, idempotencyKey: string): Promise<CatalogProduct> {
  return (await api.post<{ data: CatalogProduct }>(`${biz(businessId)}/products`, body, { idempotencyKey })).data;
}

/** Full-field write (see productPatch); `version` is sent as If-Match. */
export async function updateProduct(businessId: string, productId: string, body: Record<string, unknown>, version: number): Promise<CatalogProduct> {
  return (await api.patch<{ data: CatalogProduct }>(`${biz(businessId)}/products/${encodeURIComponent(productId)}`, body, { ifMatch: version })).data;
}

export async function createVariant(businessId: string, productId: string, body: Record<string, unknown>, idempotencyKey: string): Promise<Variant> {
  return (await api.post<{ data: Variant }>(`${biz(businessId)}/products/${encodeURIComponent(productId)}/variants`, body, { idempotencyKey })).data;
}

/** Full-field write (see variantPatch); `version` is sent as If-Match. products.price.write (+ products.write) */
export async function updateVariant(businessId: string, variantId: string, body: Record<string, unknown>, version: number): Promise<Variant> {
  return (await api.patch<{ data: Variant }>(`${biz(businessId)}/variants/${encodeURIComponent(variantId)}`, body, { ifMatch: version })).data;
}

export interface StockChange {
  variantId: string;
  branchId: string;
  quantityDelta: number;
  reason: string;
}

/** Reasoned delta; returns the new balance. inventory.adjust + branch in scope */
export async function adjustStock(businessId: string, body: StockChange, idempotencyKey: string): Promise<StockRow> {
  return (await api.post<{ data: StockRow }>(`${biz(businessId)}/inventory/adjustments`, body, { idempotencyKey })).data;
}

export interface DraftRequest {
  productId: string;
  targetLocale: 'en' | 'ar';
  instructions?: string;
}

/** AI description draft from the SAVED product (never saved or published by the server). content.write */
export async function createAiDraft(businessId: string, body: DraftRequest, idempotencyKey: string, signal?: AbortSignal): Promise<AiDraft> {
  return (await api.post<{ data: AiDraft }>(`${biz(businessId)}/content-drafts`, body, { idempotencyKey, signal, timeoutMs: 45_000 })).data;
}

/** "Snap to add": the fields Claude read from one uploaded product photo. Nothing is created by the server. */
export interface PhotoDraft {
  recognized: boolean;
  name: { en: string; ar: string };
  description: { en: string; ar: string };
  /** A category code, or short free text (the form's "Other"). Empty when not recognized. */
  category: string;
  unit: string;
  /** Suggested price in fils, or null. The shop sets the real price. */
  priceMinor: number | null;
  mediaId: string;
}

/** products.write. The photo must be this business's upload (PROCESSING or APPROVED). */
export async function createPhotoDraft(businessId: string, mediaId: string, idempotencyKey: string, signal?: AbortSignal): Promise<PhotoDraft> {
  return (await api.post<{ data: PhotoDraft }>(`${biz(businessId)}/product-drafts`, { mediaId }, { idempotencyKey, signal, timeoutMs: 60_000 })).data;
}

export interface FeatureFlags {
  aiDrafts?: boolean;
  aiGuide?: boolean;
}

let features: Promise<FeatureFlags | null> | null = null;

/** GET /v1/features (public, cached); null when the endpoint is missing or fails (then the 503 path decides). */
export function fetchFeatures(): Promise<FeatureFlags | null> {
  if (!features) {
    features = api
      .get<{ data: FeatureFlags }>('/features', { quiet: true, timeoutMs: 8000 })
      .then((r) => r.data ?? null)
      // Missing (older API) or failing: remember "unknown" for this page load; the 503 answer then decides.
      .catch(() => null);
  }
  return features;
}
