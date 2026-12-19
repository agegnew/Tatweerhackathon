// The season API's error codes in the owner's words (merged into the shared problem describer).
import { useMemo } from 'react';
import { useT } from '@liwa/i18n';
import { seasonsCopy } from './copy';

const CODES = [
  'DEPOSIT_OVER_PRICE',
  'WINDOW_ORDER',
  'OCCASION_REQUIRED',
  'NO_OCCASIONS',
  'AWARD_REQUIRED',
  'AWARD_NOT_FOUND',
  'NO_AWARD',
  'CAPACITY_BELOW_BOOKED',
  'OFFER_READY',
  'OFFER_CLOSED',
  'ONE_BY_ONE',
  'NOT_WAITING',
  'NOT_IN_PROGRESS',
  'NOT_READY',
  'DUE_DATE_PAST',
] as const;

export function useErrorWords(): Record<string, string> {
  const t = useT(seasonsCopy);
  return useMemo(() => Object.fromEntries(CODES.map((c) => [c, t(`err.${c}`)])), [t]);
}
