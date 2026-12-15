// Opening hours as the API sends them: { weekday 0=Sunday, opensLocal "09:00", closesLocal "21:00", closesNextDay? }.
// Pure helpers; wording comes from each app's dictionary. `isOpenNow` from the API is the truth for "open now":
// treat a missing value as unknown, never as open.
import { DEFAULT_TIME_ZONE } from './locale';

export interface OpeningHours {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  closesNextDay?: boolean;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday in the zone, 0 = Sunday (matches the API's `weekday`). */
export function weekdayIn(timeZone = DEFAULT_TIME_ZONE, now: string | number | Date = Date.now()): number {
  return WEEKDAYS.indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(new Date(now)));
}

/** Today's interval (or undefined when closed today). */
export function hoursToday(hours: readonly OpeningHours[] | null | undefined, timeZone = DEFAULT_TIME_ZONE, now: string | number | Date = Date.now()) {
  const day = weekdayIn(timeZone, now);
  return hours?.find((h) => h.weekday === day);
}

/** Same opening and closing time on all 7 days. */
export function sameEveryDay(hours: readonly OpeningHours[] | null | undefined): OpeningHours | undefined {
  if (!hours || hours.length !== 7) return undefined;
  const first = hours[0];
  return hours.every((h) => h.opensLocal === first.opensLocal && h.closesLocal === first.closesLocal) ? first : undefined;
}
