// After Liwa: book ahead with a deposit (backend `seasons` feature, migration 0660).
export type SeasonKind = 'BISHARA' | 'TANBEET' | 'CHAMPION' | 'MADE_TO_ORDER';
export type Occasion = 'EID_AL_FITR' | 'EID_AL_ADHA' | 'WEDDING' | 'NATIONAL_DAY' | 'OTHER';
export type DepositMethod = 'APPLE_PAY' | 'GOOGLE_PAY' | 'PROVIDER_CARD';
export type City = 'ABU_DHABI' | 'AL_AIN' | 'AL_DHAFRA' | 'DUBAI' | 'SHARJAH' | 'AJMAN' | 'UMM_AL_QUWAIN' | 'RAS_AL_KHAIMAH' | 'FUJAIRAH';
export type CareStep = 'POLLINATE' | 'CHECK_SET' | 'THIN' | 'BAG' | 'HARVEST' | 'ENTER';
export type BookingStatus = 'BOOKED' | 'ACCEPTED' | 'READY' | 'DELIVERED' | 'CANCELLED' | 'DECLINED';

export const CITIES: readonly City[] = ['ABU_DHABI', 'AL_AIN', 'DUBAI', 'SHARJAH', 'AL_DHAFRA', 'AJMAN', 'UMM_AL_QUWAIN', 'RAS_AL_KHAIMAH', 'FUJAIRAH'];
export const CARE_STEPS: readonly CareStep[] = ['POLLINATE', 'CHECK_SET', 'THIN', 'BAG', 'HARVEST', 'ENTER'];

export interface Localized {
  en: string;
  ar?: string;
}

export interface Award {
  id: string;
  businessId: string;
  business: { name: Localized };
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
  business: { name: Localized; category: string; regionId: string };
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
  status: 'OPEN' | 'PAUSED' | 'READY' | 'CLOSED';
  pickedOn: string | null;
  readyAt: string | null;
  bookable: boolean;
}

export interface Recipient {
  name: string;
  city: City;
  phoneLast4: string | null;
}

export interface SeasonBooking {
  id: string;
  reference: string;
  offer: SeasonOffer;
  businessId: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  depositMinor: number;
  balanceMinor: number;
  refundedMinor: number;
  paymentMethod: DepositMethod;
  status: BookingStatus;
  recipients: Recipient[];
  giftMessage: string | null;
  occasion: Occasion | null;
  dueDate: string | null;
  note: string | null;
  makerNote: string | null;
  madeBy: string | null;
  progress: { photoUrl: string; note: string | null; at: string } | null;
  careDone: CareStep[];
  depositPaidAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  closedAt: string | null;
  createdAt: string;
  version: number;
}

export function localized(v: Localized | undefined, locale: 'en' | 'ar'): string {
  if (!v) return '';
  return locale === 'ar' && v.ar ? v.ar : v.en;
}
