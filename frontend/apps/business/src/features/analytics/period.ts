// The Reports period lives in the URL so it survives a reload (biz-money §2.4): `?p=7d` for a preset or
// `?from=2026-12-01&to=2026-12-14` (local dates, both included) for a custom range. Default: the last 30 days.
import { customPeriod, localPeriod, validateRange, type Period } from '@liwa/utils';

export type PresetId = 'today' | '7d' | '30d' | 'month';
export const PRESETS: readonly PresetId[] = ['today', '7d', '30d', 'month'];
const isPreset = (v: string | null): v is PresetId => v !== null && (PRESETS as readonly string[]).includes(v);

export interface ParsedPeriod {
  period: Period;
  /** The URL asked for something invalid (shown as a note; the default period is used). */
  invalid: boolean;
}

export function periodFromSearch(params: { get(name: string): string | null }, now?: number): ParsedPeriod {
  const from = params.get('from');
  const to = params.get('to');
  if (from !== null || to !== null) {
    if (from && to && validateRange(from, to) === null) return { period: customPeriod(from, to), invalid: false };
    return { period: localPeriod('30d', undefined, now), invalid: true };
  }
  const p = params.get('p');
  if (isPreset(p)) return { period: localPeriod(p, undefined, now), invalid: false };
  return { period: localPeriod('30d', undefined, now), invalid: p !== null };
}

export function searchForPeriod(period: Pick<Period, 'preset' | 'fromDate' | 'toDate'>): string {
  if (period.preset !== 'custom' && isPreset(period.preset)) return `?p=${period.preset}`;
  return `?${new URLSearchParams({ from: period.fromDate, to: period.toDate }).toString()}`;
}
