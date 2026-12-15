'use client';

// The three answers a merchant can give (biz-money §3.1.3–§3.1.4): accept (also re-accept and reduce), decline,
// withdraw. Each POST carries CSRF (client) and one Idempotency-Key per intent; a 409 IDEMPOTENCY_CONFLICT (key
// reused with a changed body) is retried once with a fresh key.
import { useCallback } from 'react';
import type { Participation, ParticipationInput } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { api, errorCode, errorStatus, isApiError, newIdempotencyKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { campCopy } from './copy';

async function post(path: string, body: unknown, key: string): Promise<Participation> {
  try {
    return (await api.post<{ data: Participation }>(path, body, { idempotencyKey: key })).data;
  } catch (err) {
    if (errorCode(err) !== 'IDEMPOTENCY_CONFLICT') throw err;
    return (await api.post<{ data: Participation }>(path, body, { idempotencyKey: newIdempotencyKey() })).data;
  }
}

export function acceptTerms(businessId: string, participationId: string, body: ParticipationInput, key: string) {
  return post(`/businesses/${businessId}/campaign-participations/${participationId}/accept`, body, key);
}

export function answerWithReason(businessId: string, participationId: string, kind: 'decline' | 'withdraw', reason: string, key: string) {
  return post(`/businesses/${businessId}/campaign-participations/${participationId}/${kind}`, { reason }, key);
}

/** The first detail value of an error (`details[0][name]`). */
export function detailOf(err: unknown, name: string): unknown {
  return isApiError(err) ? err.details.find((d) => d[name] !== undefined)?.[name] : undefined;
}

/**
 * Plain words for the answer errors this area knows (biz-money §3.1.3 table), or null to let <ErrorState/> describe
 * it (network, rate limit, unknown codes; with the "Reference" id).
 */
export function useAnswerErrorText(): (err: unknown) => string | null {
  const t = useT(campCopy);
  const { locale } = useLocale();
  const { business } = useBusiness();
  const name = pickText(business.name, locale).text;
  return useCallback(
    (err: unknown) => {
      const code = errorCode(err);
      const status = errorStatus(err);
      if (status === 403 && code === 'PERMISSION_DENIED') return t('errors.forbidden', { business: name });
      if (status === 404) return t('errors.notFound');
      switch (code) {
        case 'TERMS_HASH_MISMATCH':
          return t('errors.hash');
        case 'CAMPAIGN_VERSION_STALE': {
          const n = detailOf(err, 'currentVersion');
          return t('errors.stale', { n: typeof n === 'number' ? n : '?' });
        }
        case 'CAMPAIGN_VERSION_IMMUTABLE':
          return t('errors.immutable');
        case 'INVALID_TRANSITION':
          return t('errors.transition');
        case 'CAMPAIGN_STATE_CONFLICT':
          return t('errors.ended');
        case 'BUSINESS_NOT_OPERATIONAL':
          return t('errors.notVerified');
        default:
          return null;
      }
    },
    [t, name],
  );
}

/** Errors after which the page re-reads the terms (the state changed under the merchant). */
export const REFETCH_CODES = new Set(['TERMS_HASH_MISMATCH', 'INVALID_TRANSITION', 'CAMPAIGN_STATE_CONFLICT', 'CAMPAIGN_VERSION_IMMUTABLE']);
