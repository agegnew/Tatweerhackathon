// Groups for /events by the UAE calendar date (never the device's): Happening now, Today, Tomorrow, This week (the
// next 7 UAE days), then one group per later month. Pure, so it is tested with a fixed `now`.
import { dayDiff, liwaDay } from '@/features/discovery';
import type { LiwaEvent } from './types';

export type EventGroupKind = 'now' | 'today' | 'tomorrow' | 'week' | 'month';

export interface EventGroup {
  key: string;
  kind: EventGroupKind;
  /** For a month group: the start of its first event (to word "January 2027"). */
  monthOf?: string;
  events: LiwaEvent[];
}

export function groupOf(e: Pick<LiwaEvent, 'startsAt' | 'endsAt'>, now: number): { kind: EventGroupKind; key: string } | null {
  if (Date.parse(e.endsAt) <= now) return null;
  if (Date.parse(e.startsAt) <= now) return { kind: 'now', key: 'now' };
  const diff = dayDiff(now, e.startsAt);
  if (diff <= 0) return { kind: 'today', key: 'today' };
  if (diff === 1) return { kind: 'tomorrow', key: 'tomorrow' };
  if (diff <= 7) return { kind: 'week', key: 'week' };
  return { kind: 'month', key: `month-${liwaDay(e.startsAt).slice(0, 7)}` };
}

const ORDER: Record<EventGroupKind, number> = { now: 0, today: 1, tomorrow: 2, week: 3, month: 4 };

/** Events in start order, grouped; events that already ended are left out. */
export function groupEvents(events: readonly LiwaEvent[], now: number): EventGroup[] {
  const groups = new Map<string, EventGroup>();
  const sorted = [...events].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id));
  for (const e of sorted) {
    const g = groupOf(e, now);
    if (!g) continue;
    let group = groups.get(g.key);
    if (!group) {
      group = { key: g.key, kind: g.kind, monthOf: g.kind === 'month' ? e.startsAt : undefined, events: [] };
      groups.set(g.key, group);
    }
    group.events.push(e);
  }
  return [...groups.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.monthOf ?? '').localeCompare(b.monthOf ?? ''));
}
