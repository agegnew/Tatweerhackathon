'use client';

// Draft → server quote → open (biz-sell §2.1, §3.2-3.4). The client sends only variant ids, quantities and an offer
// id; every number on the review comes from the server. One Idempotency-Key per intent (create, open), kept on a
// network failure so a retry replays instead of repeating.
import { useCallback, useRef, useState } from 'react';
import type { Checkout, OpenedCheckout } from '@liwa/api-client';
import { api, errorCode, errorStatus, newIdempotencyKey, useIntentKey } from '@/core/api';
import { isDefinitive } from '@/features/orders';
import { useBusiness } from '@/core/business';
import { sameQuote } from './sell-model';
import type { StoredBasket } from './sale-storage';

export interface QuoteBody {
  branchId: string;
  lines: Array<{ variantId: string; quantity: number }>;
  offerId?: string;
}

export function bodyOf(basket: StoredBasket, branchId: string): QuoteBody {
  return {
    branchId,
    lines: basket.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
    ...(basket.offerId ? { offerId: basket.offerId } : {}),
  };
}

export function useDraft() {
  const { businessId } = useBusiness();
  const { keyFor: createKey, reset: resetCreate } = useIntentKey();
  const { keyFor: openKey, reset: resetOpen } = useIntentKey();
  const [draft, setDraft] = useState<Checkout | null>(null);
  const quoted = useRef<StoredBasket | null>(null);

  const base = `/businesses/${businessId}/checkouts`;

  const createDraft = useCallback(
    async (body: QuoteBody): Promise<Checkout> => {
      try {
        const res = await api.post<{ data: Checkout }>(base, body, { idempotencyKey: createKey(body) });
        resetCreate();
        return res.data;
      } catch (err) {
        if (isDefinitive(err)) resetCreate();
        throw err;
      }
    },
    [base, createKey, resetCreate],
  );

  /** Server quote for this basket: create the draft, or PATCH it (If-Match; one retry after a 412). */
  const quote = useCallback(
    async (basket: StoredBasket, branchId: string, force = false): Promise<Checkout> => {
      const snapshot: StoredBasket = { ...basket, branchId };
      if (!force && draft && draft.status === 'DRAFT' && quoted.current && sameQuote(quoted.current, snapshot)) return draft;
      const body = bodyOf(basket, branchId);
      let next: Checkout;
      if (!draft || draft.status !== 'DRAFT') {
        next = await createDraft(body);
      } else {
        try {
          next = (await api.patch<{ data: Checkout }>(`${base}/${draft.id}`, body, { ifMatch: draft.version })).data;
        } catch (err) {
          if (errorStatus(err) === 412) {
            const fresh = (await api.get<{ data: Checkout }>(`${base}/${draft.id}`)).data;
            if (fresh.status !== 'DRAFT') next = await createDraft(body);
            else next = (await api.patch<{ data: Checkout }>(`${base}/${draft.id}`, body, { ifMatch: fresh.version })).data;
          } else if (errorCode(err) === 'CHECKOUT_STATE_CONFLICT' || errorStatus(err) === 404) {
            next = await createDraft(body);
          } else {
            throw err;
          }
        }
      }
      quoted.current = snapshot;
      setDraft(next);
      return next;
    },
    [base, createDraft, draft],
  );

  /** Open the quoted draft: holds stock, freezes the terms and returns the QR link (replayed on retry). */
  const open = useCallback(
    async (d: Checkout): Promise<OpenedCheckout> => {
      const key = openKey({ id: d.id, version: d.version });
      try {
        const res = await api.post<{ data: OpenedCheckout }>(`${base}/${d.id}/open`, undefined, { idempotencyKey: key, ifMatch: d.version });
        resetOpen();
        return res.data;
      } catch (err) {
        if (isDefinitive(err)) resetOpen();
        throw err;
      }
    },
    [base, openKey, resetOpen],
  );

  const refetch = useCallback(
    async (id: string): Promise<Checkout> => {
      const fresh = (await api.get<{ data: Checkout }>(`${base}/${id}`)).data;
      setDraft(fresh);
      return fresh;
    },
    [base],
  );

  /** Forget the draft locally; cancel it on the server best-effort (a DRAFT holds no stock). */
  const discard = useCallback(
    (reason: string | null) => {
      const d = draft;
      setDraft(null);
      quoted.current = null;
      if (d && d.status === 'DRAFT' && reason) {
        void api.post(`/checkouts/${d.id}/cancel`, { reason }, { quiet: true, idempotencyKey: newIdempotencyKey() }).catch(() => undefined);
      }
    },
    [draft],
  );

  /** Mark the current quote stale (e.g. after a price change) so the next review re-quotes. */
  const invalidate = useCallback(() => {
    quoted.current = null;
  }, []);

  const isFresh = useCallback(
    (basket: StoredBasket, branchId: string | null) =>
      !!draft && draft.status === 'DRAFT' && !!quoted.current && !!branchId && sameQuote(quoted.current, { ...basket, branchId }),
    [draft],
  );

  return { draft, quote, open, refetch, discard, invalidate, isFresh };
}
