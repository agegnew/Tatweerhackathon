'use client';

// Data of the terms page (biz-money §2.2): the participation and its exact terms, the served version, the shop's
// catalog (the form's rows: an INVITED participation has no products yet and `eligibleProducts` lists only already
// accepted items), stock per location (inventory.read only) and, for new terms, the previous version to compare.
import type { LocalizedText, Product } from '@liwa/api-client';
import { api, errorStatus } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import {
  SERVED_STATUSES,
  fetchParticipationDetail,
  fetchParticipations,
  fetchServedVersion,
  type ParticipationDetail,
} from '@/features/money';

export interface CatalogItem {
  variantId: string;
  productName: LocalizedText;
  label: string;
  sku: string;
  priceMinor: number;
}

export interface Catalog {
  items: CatalogItem[];
  byVariant: Map<string, CatalogItem>;
  /** `${variantId}:${branchId}` → units available now (only with inventory.read). */
  stock: Map<string, number>;
  stockKnown: boolean;
}

type PageOf<T> = { data: T[]; page?: { nextCursor: string | null } };

async function pages<T>(path: string, signal: AbortSignal, max = 3): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null | undefined;
  for (let i = 0; i < max; i++) {
    const res = await api.get<PageOf<T>>(path, { signal, query: { limit: 100, cursor: cursor ?? undefined } });
    out.push(...res.data);
    cursor = res.page?.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export async function loadCatalog(businessId: string, withStock: boolean, signal: AbortSignal): Promise<Catalog> {
  const [products, inventory] = await Promise.all([
    pages<Product>(`/businesses/${businessId}/products`, signal),
    withStock
      ? pages<{ variantId: string; branchId: string; available: number }>(`/businesses/${businessId}/inventory`, signal).catch((err: unknown) => {
          // Stock is a hint only: a 403 (no inventory.read after all) must not block the form.
          if (errorStatus(err) === 403) return null;
          throw err;
        })
      : Promise.resolve(null),
  ]);
  const items: CatalogItem[] = [];
  for (const p of products) {
    if (p.status !== 'ACTIVE') continue;
    for (const v of p.variants) {
      if (v.active === false) continue;
      items.push({ variantId: v.id, productName: p.name, label: v.label, sku: v.sku, priceMinor: v.priceMinor });
    }
  }
  const stock = new Map<string, number>();
  for (const row of inventory ?? []) stock.set(`${row.variantId}:${row.branchId}`, row.available);
  return { items, byVariant: new Map(items.map((i) => [i.variantId, i])), stock, stockKnown: inventory !== null };
}

export function useParticipation(participationId: string) {
  const { businessId, can } = useBusiness();
  const detail = useBusinessQuery(['participation', participationId], (signal) => fetchParticipationDetail(businessId, participationId, signal), {
    refetchOnFocus: true,
  });
  const d = detail.data;
  const campaignId = d?.participation.campaignId;
  const campaignStatus = d?.campaignTerms.status;

  const served = useBusinessQuery(campaignId && campaignStatus ? ['served', campaignId, campaignStatus, d?.campaignTerms.version] : null, (signal) =>
    campaignStatus && SERVED_STATUSES.has(campaignStatus) ? fetchServedVersion(campaignId!, signal) : Promise.resolve(null),
  );

  const catalog = useBusinessQuery(d ? ['campaign-catalog'] : null, (signal) => loadCatalog(businessId, can('inventory.read'), signal));

  // New terms: the business's previous version of the same campaign, to say what changed (gap G11).
  const wantsPrevious = !!d && d.participation.campaignVersion > 1 && (d.participation.status === 'PROPOSED' || d.participation.status === 'INVITED');
  const previous = useBusinessQuery<ParticipationDetail | null>(wantsPrevious ? ['participation-previous', participationId] : null, async (signal) => {
    const list = await fetchParticipations(businessId, signal);
    const older = list
      .filter((p) => p.campaignId === campaignId && p.campaignVersion < d!.participation.campaignVersion)
      .sort((a, b) => b.campaignVersion - a.campaignVersion)[0];
    return older ? fetchParticipationDetail(businessId, older.id, signal) : null;
  });

  return { detail, served, catalog, previous };
}

/** After 409 CAMPAIGN_VERSION_STALE: the participation of the newest version of this campaign, if the business has one. */
export async function newestParticipationId(businessId: string, campaignId: string, currentVersion: number | undefined): Promise<string | null> {
  const list = await fetchParticipations(businessId);
  const same = list.filter((p) => p.campaignId === campaignId);
  const exact = currentVersion !== undefined ? same.find((p) => p.campaignVersion === currentVersion) : undefined;
  const newest = exact ?? same.sort((a, b) => b.campaignVersion - a.campaignVersion)[0];
  return newest?.id ?? null;
}
