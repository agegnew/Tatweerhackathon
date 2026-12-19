// Book ahead: the season offers and bookings of one business (backend seasons module). Deposits are simulated.
import { api } from '@/core/api';

export type SeasonKind = 'BISHARA' | 'TANBEET' | 'CHAMPION' | 'MADE_TO_ORDER';
export type OfferStatus = 'OPEN' | 'PAUSED' | 'READY' | 'CLOSED';
export type BookingStatus = 'BOOKED' | 'ACCEPTED' | 'READY' | 'DELIVERED' | 'CANCELLED' | 'DECLINED';
export type Occasion = 'EID_AL_FITR' | 'EID_AL_ADHA' | 'WEDDING' | 'NATIONAL_DAY' | 'OTHER';

export const KINDS: readonly SeasonKind[] = ['BISHARA', 'TANBEET', 'CHAMPION', 'MADE_TO_ORDER'];
export const OCCASIONS: readonly Occasion[] = ['EID_AL_FITR', 'EID_AL_ADHA', 'WEDDING', 'NATIONAL_DAY', 'OTHER'];

export interface Localized {
  en: string;
  ar?: string | null;
}

export interface Award {
  id: string;
  businessId: string;
  competition: Localized;
  category: Localized;
  place: number;
  seasonYear: number;
  sourceUrl: string | null;
  validUntil: string;
}

export interface SeasonOffer {
  id: string;
  businessId: string;
  kind: SeasonKind;
  title: Localized;
  unit: Localized;
  variety: string | null;
  priceMinor: number;
  depositMinor: number;
  capacity: number;
  booked: number;
  left: number;
  maxPerBooking: number;
  windowStart: string;
  windowEnd: string;
  occasions: Occasion[];
  award: Award | null;
  status: OfferStatus;
  pickedOn: string | null;
  readyAt: string | null;
  bookable: boolean;
  counts: Partial<Record<BookingStatus, number>>;
}

export interface Recipient {
  name: string;
  city: string;
  phoneLast4: string | null;
  phone?: string | null;
}

export interface SeasonBooking {
  id: string;
  reference: string;
  offer: Omit<SeasonOffer, 'counts'>;
  businessId: string;
  quantity: number;
  totalMinor: number;
  depositMinor: number;
  balanceMinor: number;
  refundedMinor: number;
  status: BookingStatus;
  recipients: Recipient[];
  giftMessage: string | null;
  occasion: Occasion | null;
  dueDate: string | null;
  note: string | null;
  makerNote: string | null;
  madeBy: string | null;
  progress: { photoUrl: string; note: string | null; at: string } | null;
  createdAt: string;
  customer?: { displayName: string };
}

export interface OfferInput {
  kind: SeasonKind;
  title: { en: string; ar?: string };
  unit: { en: string; ar?: string };
  variety?: string;
  priceMinor: number;
  depositMinor: number;
  capacity: number;
  maxPerBooking: number;
  windowStart: string;
  windowEnd: string;
  occasions: Occasion[];
  awardId?: string;
}

const biz = (businessId: string) => `/businesses/${encodeURIComponent(businessId)}`;

export async function fetchOffers(businessId: string, signal: AbortSignal): Promise<SeasonOffer[]> {
  return (await api.get<{ data: SeasonOffer[] }>(`${biz(businessId)}/management/season-offers`, { signal })).data;
}

export async function fetchAwards(businessId: string, signal: AbortSignal): Promise<Award[]> {
  return (await api.get<{ data: Award[] }>(`${biz(businessId)}/awards`, { signal })).data;
}

export async function fetchBookings(businessId: string, offerId: string, signal: AbortSignal): Promise<SeasonBooking[]> {
  const q = new URLSearchParams({ offerId, limit: '100' });
  return (await api.get<{ data: SeasonBooking[] }>(`${biz(businessId)}/management/season-bookings?${q}`, { signal })).data;
}

export async function createOffer(businessId: string, input: OfferInput, idempotencyKey: string): Promise<SeasonOffer> {
  return (await api.post<{ data: SeasonOffer }>(`${biz(businessId)}/season-offers`, input, { idempotencyKey })).data;
}

export async function patchOffer(businessId: string, offerId: string, body: { status?: 'OPEN' | 'PAUSED' | 'CLOSED'; capacity?: number }): Promise<SeasonOffer> {
  return (await api.patch<{ data: SeasonOffer }>(`${biz(businessId)}/season-offers/${encodeURIComponent(offerId)}`, body)).data;
}

export async function markOfferReady(businessId: string, offerId: string, pickedOn?: string): Promise<SeasonOffer> {
  return (await api.post<{ data: SeasonOffer }>(`${biz(businessId)}/season-offers/${encodeURIComponent(offerId)}/ready`, pickedOn ? { pickedOn } : {})).data;
}

export async function deliverAll(businessId: string, offerId: string): Promise<{ delivered: number }> {
  return (await api.post<{ data: { delivered: number } }>(`${biz(businessId)}/season-offers/${encodeURIComponent(offerId)}/deliver-all`, {})).data;
}

export type BookingAction = 'accept' | 'decline' | 'progress' | 'ready' | 'deliver';

export async function bookingAction(businessId: string, bookingId: string, action: BookingAction, body: object = {}): Promise<SeasonBooking> {
  return (await api.post<{ data: SeasonBooking }>(`${biz(businessId)}/season-bookings/${encodeURIComponent(bookingId)}/${action}`, body)).data;
}

export function localized(v: Localized | null | undefined, locale: 'en' | 'ar'): string {
  if (!v) return '';
  return (locale === 'ar' && v.ar?.trim()) || v.en;
}

/** Today in the UAE as YYYY-MM-DD. */
export function todayDubai(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
}

/** The path of an uploaded photo (the API keeps https links or site paths; local uploads come back as http://). */
export function photoPath(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === 'https:' && u.origin !== window.location.origin ? u.toString() : `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}
