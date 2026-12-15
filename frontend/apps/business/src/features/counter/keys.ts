// Keys for experience stamps (biz-sell §2.5): the API dedupes one stamp per visitor per experience occurrence, so
// the same name and session must always give the same key. Letters of any script are kept (Arabic names too).

/** "Pottery Workshop!" → "pottery-workshop" (≤ 100 chars, never empty for a non-blank input). */
export function slug(value: string, max = 100): string {
  const s = value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, max).replace(/-+$/g, '');
}

/** Date and hour in Asia/Dubai (the business day of the demo region): { date: '2026-12-15', hour: '14' }. */
export function dubaiSlot(now: number | Date = Date.now()): { date: string; hour: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now instanceof Date ? now : new Date(now));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: get('hour').padStart(2, '0') };
}

export type SessionChoice = 'now' | 'morning' | 'afternoon' | 'evening' | 'custom';

/** Occurrence key for a session choice: "2026-12-15-1400", "2026-12-15-morning", or "2026-12-15-<custom slug>". */
export function occurrenceKey(choice: SessionChoice, custom: string, now: number | Date = Date.now()): string {
  const { date, hour } = dubaiSlot(now);
  if (choice === 'now') return `${date}-${hour}00`;
  if (choice === 'custom') return slug(`${date} ${custom}`);
  return `${date}-${choice}`;
}

/** Remember up to 8 experience names, most recent first (suggestions on this device). */
export function rememberName(list: readonly string[], name: string): string[] {
  const clean = name.trim();
  if (!clean) return [...list];
  return [clean, ...list.filter((n) => n.toLocaleLowerCase() !== clean.toLocaleLowerCase())].slice(0, 8);
}
