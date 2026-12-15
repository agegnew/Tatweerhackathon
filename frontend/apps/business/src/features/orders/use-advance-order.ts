'use client';

// POST /businesses/{b}/orders/{o}/fulfillment with If-Match (the order version) and one Idempotency-Key per intent.
// Used by the order detail, the sale monitor ("Handed over") and Counter → Pickups.
import { useCallback } from 'react';
import type { Order } from '@liwa/api-client';
import { api, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { isDefinitive } from './errors';
import type { EvidenceKind, ToStatus } from './transitions';

/** Audit text stored with a completion (the API requires evidence; it is data, not interface copy). */
export function evidenceText(kind: EvidenceKind, branchName?: string | null): string {
  switch (kind) {
    case 'handover':
      return 'Handed over at the counter';
    case 'collected':
      return branchName ? `Collected by customer at ${branchName}` : 'Collected by customer at the pickup point';
    case 'delivered':
      return 'Delivered to customer';
  }
}

export interface AdvanceExtra {
  evidence?: string;
  carrierReference?: string;
  reason?: string;
}

export function useAdvanceOrder(): (order: Pick<Order, 'id' | 'version'>, toStatus: ToStatus, extra?: AdvanceExtra) => Promise<Order> {
  const { businessId } = useBusiness();
  const { keyFor, reset } = useIntentKey();
  return useCallback(
    async (order, toStatus, extra = {}) => {
      const body = { toStatus, ...extra };
      const key = keyFor({ orderId: order.id, version: order.version, ...body });
      try {
        const res = await api.post<{ data: Order }>(`/businesses/${businessId}/orders/${order.id}/fulfillment`, body, {
          idempotencyKey: key,
          ifMatch: order.version,
        });
        reset();
        return res.data;
      } catch (err) {
        if (isDefinitive(err)) reset();
        throw err;
      }
    },
    [businessId, keyFor, reset],
  );
}
