// Display-only formatting. Amounts arrive from the API in minor units (fils) and are never computed here.

const aed = new Intl.NumberFormat('en-AE', { style: 'currency', currency: 'AED', minimumFractionDigits: 2 });

export function money(minor: number): string {
  return aed.format(minor / 100);
}

export interface LocalizedText {
  en?: string;
  ar?: string;
}

export function text(value: LocalizedText | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value.en ?? value.ar ?? '';
}

export interface OpeningHours {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  closesNextDay?: boolean;
}

/** Weekday in Liwa (Asia/Dubai), 0 = Sunday, matching the API's `weekday`. */
function liwaWeekday(now = new Date()): number {
  const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Dubai' }).format(now);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

export function hoursToday(hours: OpeningHours[] | undefined): string {
  const today = hours?.find((h) => h.weekday === liwaWeekday());
  if (!today) return 'Closed today';
  return `Open today ${today.opensLocal} to ${today.closesLocal}`;
}

export function hoursSummary(hours: OpeningHours[] | undefined): string {
  if (!hours?.length) return 'Hours not published';
  const first = hours[0];
  const same = hours.length === 7 && hours.every((h) => h.opensLocal === first.opensLocal && h.closesLocal === first.closesLocal);
  return same ? `Open every day, ${first.opensLocal} to ${first.closesLocal}` : hoursToday(hours);
}

export function dateTime(iso: string | undefined): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dubai' }).format(new Date(iso));
}

export function time(iso: string | undefined): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: 'Asia/Dubai' }).format(new Date(iso));
}

const ORDER_STATUS: Record<string, string> = {
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  READY: 'Ready for pickup',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
  PARTIALLY_REFUNDED: 'Partly refunded',
};

export function orderStatus(status: string): string {
  return ORDER_STATUS[status] ?? status.charAt(0) + status.slice(1).toLowerCase().replaceAll('_', ' ');
}

const STAMP_STATUS: Record<string, string> = {
  UNCLAIMED: 'Stamp not claimed yet',
  PENDING_PAYMENT: 'Stamped once paid',
  PENDING_FULFILLMENT: 'Stamped when you collect it',
  PENDING_SYNC: 'Your passport is updating',
  AWARDED: 'Stamped in your passport',
  INELIGIBLE: 'No stamp for this order',
};

export function stampStatus(status: string | undefined): string {
  return (status && STAMP_STATUS[status]) || '';
}

/** Stable pick from a small palette, so a business keeps its colour everywhere. */
export function toneFor(id: string): string {
  const tones = ['#17392f', '#8a5414', '#4a3c8c', '#2f5d6b'];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return tones[Math.abs(h) % tones.length];
}

export function initial(name: string): string {
  const words = name.replace(/^Demo\s+/i, '').trim();
  return (words.charAt(0) || '?').toUpperCase();
}
