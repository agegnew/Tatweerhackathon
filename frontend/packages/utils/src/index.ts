// @liwa/utils: pure helpers shared by the three apps, plus two client hooks for business/admin
// (the customer app imports the same hooks through src/core/use-poll.ts and src/core/use-countdown.ts).
// Area-owned modules can also be imported by path: `@liwa/utils/report`, `@liwa/utils/period`, …
export { DEFAULT_TIME_ZONE, LOCALE_TAGS, dirOf, parseLocale } from './locale';
export type { Locale } from './locale';
export { bpToFraction, filsToInput, formatAed, formatMinorPlain, formatMoney, formatNumber, formatPercent, ratio, toFils } from './money';
export {
  formatClock,
  formatDate,
  formatDateTime,
  formatDuration,
  formatList,
  formatRelative,
  formatTime,
  formatWallTime,
} from './datetime';
export type { DateInput, DateStyle } from './datetime';
export {
  FESTIVAL_START,
  MAX_WINDOW_DAYS,
  addDays,
  customPeriod,
  daysBetween,
  formatPeriod,
  isLocalDate,
  localDateOf,
  localPeriod,
  regionWindow,
  startOfLocalDay,
  validateRange,
  windowQuery,
  zoneOffset,
} from './period';
export type { LocalDate, Period, PeriodPreset, TimeWindow } from './period';
export { encodeCounterCode, parseCounterCode, proofCode, redeemCode } from './counter-code';
export type { CounterCode, CounterCodeKind, ProofPurpose } from './counter-code';
export { appUrl, safeNextPath } from './app-url';
export type { AppName } from './app-url';
export { hoursToday, sameEveryDay, weekdayIn } from './hours';
export type { OpeningHours } from './hours';
export { useCountdown, useNow, usePoll } from './hooks';
export type { Countdown, CountdownOptions, PollOptions, PollState, PollTick } from './hooks';
