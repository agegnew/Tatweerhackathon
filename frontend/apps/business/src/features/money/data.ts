'use client';

// Reads shared by Campaigns, Money and the BoxChildPanel. Every call is scoped to the business in the URL; the API
// enforces the permissions (403) and membership (404).
import type { PublicCampaign } from '@liwa/api-client';
import { api, errorStatus } from '@/core/api';
import type { MerchantOrder, ParticipationDetail, ParticipationListItem, Settlement } from './types';

type PageOf<T> = { data: T[]; page?: { nextCursor: string | null } };

/** Every participation of the business (latest and served versions), following the cursor (at most 5 pages). */
export async function fetchParticipations(businessId: string, signal?: AbortSignal): Promise<ParticipationListItem[]> {
  const out: ParticipationListItem[] = [];
  let cursor: string | null | undefined;
  for (let i = 0; i < 5; i++) {
    const res = await api.get<PageOf<ParticipationListItem>>(`/businesses/${businessId}/campaign-participations`, {
      signal,
      query: { limit: 100, cursor: cursor ?? undefined },
    });
    out.push(...res.data);
    cursor = res.page?.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export async function fetchParticipationDetail(businessId: string, participationId: string, signal?: AbortSignal): Promise<ParticipationDetail> {
  return (await api.get<{ data: ParticipationDetail }>(`/businesses/${businessId}/campaign-participations/${participationId}`, { signal })).data;
}

/** The version customers are served (PUBLISHED / PAUSED / ENDED campaigns), or null when nothing is served (404). */
export async function fetchServedVersion(campaignId: string, signal?: AbortSignal): Promise<number | null> {
  try {
    return (await api.get<{ data: PublicCampaign }>(`/campaigns/${campaignId}`, { signal, quiet: true })).data.version;
  } catch (err) {
    if (errorStatus(err) === 404) return null;
    throw err;
  }
}

/** Campaign statuses for which GET /v1/campaigns/{id} can answer (a served version exists). */
export const SERVED_STATUSES = new Set<PublicCampaign['status']>(['PUBLISHED', 'PAUSED', 'ENDED']);

// The orders list may not filter by channel yet (_backend-additions B6): try ?channel=BOX once, remember a 400.
let channelFilter: boolean | undefined;

/** The business's Liwa Box child orders (newest first). Needs orders.read. */
export async function fetchBoxOrders(businessId: string, signal?: AbortSignal): Promise<MerchantOrder[]> {
  if (channelFilter !== false) {
    try {
      const res = await api.get<PageOf<MerchantOrder>>(`/businesses/${businessId}/orders`, { signal, quiet: true, query: { channel: 'BOX', limit: 100 } });
      channelFilter = true;
      return res.data.filter((o) => o.channel === 'BOX');
    } catch (err) {
      if (errorStatus(err) !== 400) throw err;
      channelFilter = false;
    }
  }
  const out: MerchantOrder[] = [];
  let cursor: string | null | undefined;
  for (let i = 0; i < 3; i++) {
    const res = await api.get<PageOf<MerchantOrder>>(`/businesses/${businessId}/orders`, { signal, query: { limit: 100, cursor: cursor ?? undefined } });
    out.push(...res.data.filter((o) => o.channel === 'BOX'));
    cursor = res.page?.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export async function fetchSettlementsPage(
  businessId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<{ items: Settlement[]; nextCursor: string | null }> {
  const res = await api.get<PageOf<Settlement>>(`/businesses/${businessId}/settlements`, { signal, query: { limit: 100, cursor: cursor ?? undefined } });
  return { items: res.data, nextCursor: res.page?.nextCursor ?? null };
}

/** The statement of one BOX child order (searches at most 3 pages, newest first), or null. */
export async function findSettlementForOrder(businessId: string, orderId: string, signal?: AbortSignal): Promise<Settlement | null> {
  let cursor: string | null = null;
  for (let i = 0; i < 3; i++) {
    const page: { items: Settlement[]; nextCursor: string | null } = await fetchSettlementsPage(businessId, cursor, signal);
    const hit = page.items.find((s) => s.orderId === orderId);
    if (hit) return hit;
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return null;
}

export async function fetchOrder(orderId: string, signal?: AbortSignal): Promise<MerchantOrder> {
  return (await api.get<{ data: MerchantOrder }>(`/orders/${orderId}`, { signal })).data;
}
