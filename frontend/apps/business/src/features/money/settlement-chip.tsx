'use client';

import { useT } from '@liwa/i18n';
import { StatusChip, statusTone } from '@liwa/ui';
import { moneyCopy } from './copy';
import type { SettlementStatus } from './types';

/** Statement status in plain words (biz-money §2.3 table), with the shared Settlement tone. */
export function SettlementChip({ status, size = 'm' }: { status: SettlementStatus; size?: 's' | 'm' }) {
  const t = useT(moneyCopy);
  return <StatusChip tone={statusTone('Settlement', status)} label={t(`settlement.${status}`)} size={size} />;
}
