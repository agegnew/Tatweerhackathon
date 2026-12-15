'use client';

// The Campaigns list data (biz-money §2.1): the participations (the list has no campaign name, status or dates, gap
// G7), then each one's terms (at most 4 in parallel; one failing card doesn't blank the page), then the version each
// published campaign serves. Refetches when the tab regains focus (the admin may publish meanwhile); no polling.
import { useCallback } from 'react';
import { useBusiness, useBusinessQuery } from '@/core/business';
import {
  SERVED_STATUSES,
  fetchParticipationDetail,
  fetchParticipations,
  fetchServedVersion,
  mapLimit,
  settle,
  type CampaignStatus,
  type ParticipationDetail,
  type ParticipationListItem,
} from '@/features/money';
import { chipState, servedVersionOf, type ChipState } from './state';

export interface CampaignEntry {
  participation: ParticipationListItem;
  detail: ParticipationDetail | null;
  detailError: unknown;
}

export interface CampaignsData {
  entries: CampaignEntry[];
  /** campaignId → served version (null: nothing served; missing: the read failed). */
  served: Record<string, number | null>;
}

export function campaignStatusOf(e: CampaignEntry): CampaignStatus | undefined {
  return e.detail?.campaignTerms.status ?? e.participation.campaign?.status ?? undefined;
}

export function entryChip(e: CampaignEntry, served: CampaignsData['served']): ChipState {
  const status = campaignStatusOf(e);
  return chipState(e.participation, status, servedVersionOf(served[e.participation.campaignId], status, e.participation));
}

export async function loadCampaigns(businessId: string, signal?: AbortSignal): Promise<CampaignsData> {
  const list = await fetchParticipations(businessId, signal);
  const details = await mapLimit(list, 4, (p) => settle(fetchParticipationDetail(businessId, p.id, signal)), signal);
  const entries: CampaignEntry[] = list.map((participation, i) => {
    const d = details[i];
    return { participation, detail: d.ok ? d.value : null, detailError: d.ok ? null : d.error };
  });
  const ids = [
    ...new Set(
      entries.filter((e) => {
        const s = campaignStatusOf(e);
        return s !== undefined && SERVED_STATUSES.has(s);
      }).map((e) => e.participation.campaignId),
    ),
  ];
  const versions = await mapLimit(ids, 4, (id) => settle(fetchServedVersion(id, signal)), signal);
  const served: Record<string, number | null> = {};
  ids.forEach((id, i) => {
    const v = versions[i];
    if (v.ok) served[id] = v.value;
  });
  // Campaigns that cannot be served yet (INVITING, READY, DRAFT): nothing is served.
  for (const e of entries) {
    const s = campaignStatusOf(e);
    if (s !== undefined && !SERVED_STATUSES.has(s) && !(e.participation.campaignId in served)) served[e.participation.campaignId] = null;
  }
  return { entries, served };
}

export function useCampaigns() {
  const { businessId, can } = useBusiness();
  const query = useBusinessQuery(can('campaigns.read') ? ['campaigns'] : null, (signal) => loadCampaigns(businessId, signal), { refetchOnFocus: true });
  const { setData } = query;

  /** Re-read one card's terms after its detail failed. */
  const retryDetail = useCallback(
    async (participationId: string) => {
      const r = await settle(fetchParticipationDetail(businessId, participationId));
      setData((prev) =>
        prev
          ? {
              ...prev,
              entries: prev.entries.map((e) =>
                e.participation.id === participationId ? { ...e, detail: r.ok ? r.value : e.detail, detailError: r.ok ? null : r.error } : e,
              ),
            }
          : prev,
      );
    },
    [businessId, setData],
  );

  return { ...query, retryDetail };
}

/** Home card count: INVITED + PROPOSED participations of open campaigns (biz-money §2.6). Needs campaigns.read. */
export function usePendingCampaigns() {
  const { businessId, can } = useBusiness();
  const allowed = can('campaigns.read');
  const query = useBusinessQuery(
    allowed ? ['campaigns-pending'] : null,
    async (signal) => {
      const list = await fetchParticipations(businessId, signal);
      const pending = list.filter(
        (p) => (p.status === 'INVITED' || p.status === 'PROPOSED') && p.campaign?.status !== 'ENDED' && p.campaign?.status !== 'CANCELLED',
      );
      return { count: pending.length, firstId: pending[0]?.id ?? null };
    },
    { refetchOnFocus: true },
  );
  return { allowed, count: query.data?.count ?? 0, firstId: query.data?.firstId ?? null, loading: query.loading, error: query.error };
}
