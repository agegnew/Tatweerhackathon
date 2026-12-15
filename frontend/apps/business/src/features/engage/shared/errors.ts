'use client';

// Error words for the engage screens. Each screen maps the codes it knows to its own sentences (§4 tables); anything
// else goes through the shared describer (@liwa/i18n), so a rate limit, a lost connection or a 5xx always reads in plain
// words with a support reference. Raw server messages are never shown.
import { useCallback } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { isApiError, type ApiErrorDetail } from '@liwa/api-client';
import { engageCopy } from './copy';

export function codeOf(err: unknown): string | undefined {
  return isApiError(err) ? err.code : undefined;
}

export function statusOf(err: unknown): number | undefined {
  return isApiError(err) ? err.status : undefined;
}

export function detailsOf(err: unknown): ApiErrorDetail[] {
  return isApiError(err) ? err.details : [];
}

/** Field paths named by a 400/422 (`rules.percentBps`, `endsAt`, `title.en`). */
export function fieldsOf(err: unknown): string[] {
  return detailsOf(err)
    .map((d) => (typeof d.field === 'string' ? d.field : null))
    .filter((f): f is string => !!f);
}

/** First detail matching a field (prefix match: `rules` matches `rules.percentBps`). */
export function detailFor(err: unknown, field: string): ApiErrorDetail | undefined {
  return detailsOf(err).find((d) => typeof d.field === 'string' && (d.field === field || d.field.startsWith(`${field}.`)));
}

export interface Problem {
  text: string;
  reference?: string;
}

/**
 * `problem(err, { CODE: 'sentence' })` → the sentence for that code, else the shared words for the common ones
 * (permission, not verified, conflicts) and finally the generic describer. Null for a cancelled request.
 */
export function useProblem(): (err: unknown, byCode?: Record<string, string | undefined>) => Problem | null {
  const t = useT(engageCopy);
  const describe = useDescribeError();
  return useCallback(
    (err, byCode = {}) => {
      const d = describe(err);
      if (!d) return null;
      const code = d.code ?? '';
      const own = byCode[code];
      if (own) return { text: own, reference: d.reference };
      if (code === 'PERMISSION_DENIED') return { text: t('err.permission'), reference: d.reference };
      if (code === 'BUSINESS_NOT_OPERATIONAL') return { text: t('err.notOperational'), reference: d.reference };
      if (code === 'VERSION_CONFLICT' || d.status === 412) return { text: t('err.versionConflict'), reference: d.reference };
      if (code === 'IF_MATCH_REQUIRED') return { text: t('err.reload'), reference: d.reference };
      if (d.status === 404) return { text: t('err.notFound'), reference: d.reference };
      if (d.status === 400 && code === 'VALIDATION_ERROR') return { text: t('err.checkFields'), reference: d.reference };
      return { text: d.title, reference: d.reference };
    },
    [describe, t],
  );
}
