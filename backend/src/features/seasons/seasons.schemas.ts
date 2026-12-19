import { z } from 'zod';
import { zQueryInt, zUuid } from '../../core/http/zod.pipe';

/** After Liwa (0660): what a farm or maker offers to book ahead. */
export const SEASON_KINDS = ['BISHARA', 'TANBEET', 'CHAMPION', 'MADE_TO_ORDER'] as const;
export type SeasonKind = (typeof SEASON_KINDS)[number];

export const OCCASIONS = ['EID_AL_FITR', 'EID_AL_ADHA', 'WEDDING', 'NATIONAL_DAY', 'OTHER'] as const;
export type Occasion = (typeof OCCASIONS)[number];

/** Simulated AirPay methods a deposit can use (the demo wallet is for in-person sales only). */
export const DEPOSIT_METHODS = ['APPLE_PAY', 'GOOGLE_PAY', 'PROVIDER_CARD'] as const;

/**
 * Tanbeet care calendar: one home palm from pollen to the Kharayef Al Bayt (Home Harvest) entry in July. The customer
 * app owns the wording and dates; the server only keeps which steps the family has done.
 */
export const CARE_STEPS = ['POLLINATE', 'CHECK_SET', 'THIN', 'BAG', 'HARVEST', 'ENTER'] as const;
export type CareStep = (typeof CARE_STEPS)[number];

/** Where a Bishara basket can go: inside the UAE only (one chilled run per Bishara day). */
export const UAE_CITIES = [
  'ABU_DHABI',
  'AL_AIN',
  'AL_DHAFRA',
  'DUBAI',
  'SHARJAH',
  'AJMAN',
  'UMM_AL_QUWAIN',
  'RAS_AL_KHAIMAH',
  'FUJAIRAH',
] as const;

const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Not a calendar date');

const localized = (min: number, max: number) =>
  z
    .object({
      en: z.string().trim().min(min).max(max),
      ar: z.string().trim().min(min).max(max).optional(),
    })
    .strict();

const zHttpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((s) => /^https:\/\/[^\s]+$/.test(s), 'Use an https:// link');

/** A photo the maker shares: an https link or a path on this site (uploaded media). */
const zPhoto = z
  .string()
  .trim()
  .max(500)
  .refine((s) => /^https:\/\/[^\s]+$/.test(s) || /^\/[^\s/][^\s]*$/.test(s), 'Use an https:// link or a site path');

export const OfferInput = z
  .object({
    kind: z.enum(SEASON_KINDS),
    title: localized(2, 60),
    unit: localized(1, 40),
    variety: z.string().trim().min(2).max(40).optional(),
    priceMinor: z.number().int().min(100).max(10_000_000),
    depositMinor: z.number().int().min(100).max(10_000_000),
    capacity: z.number().int().min(1).max(5000),
    maxPerBooking: z.number().int().min(1).max(20).default(6),
    windowStart: zDate,
    windowEnd: zDate,
    occasions: z.array(z.enum(OCCASIONS)).max(5).default([]),
    awardId: zUuid.optional(),
  })
  .strict();
export type OfferInputDto = z.infer<typeof OfferInput>;

export const OfferPatch = z
  .object({
    status: z.enum(['OPEN', 'PAUSED', 'CLOSED']).optional(),
    capacity: z.number().int().min(1).max(5000).optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || v.capacity !== undefined, 'Nothing to change');
export type OfferPatchDto = z.infer<typeof OfferPatch>;

export const ReadyInput = z
  .object({
    pickedOn: zDate.optional(),
  })
  .strict();
export type ReadyInputDto = z.infer<typeof ReadyInput>;

const Recipient = z
  .object({
    name: z.string().trim().min(2).max(60),
    city: z.enum(UAE_CITIES),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ]{8,16}$/, 'Use a phone number')
      .optional(),
  })
  .strict();
export type RecipientInput = z.infer<typeof Recipient>;

export const BookingInput = z
  .object({
    quantity: z.number().int().min(1).max(20),
    paymentMethod: z.enum(DEPOSIT_METHODS),
    recipients: z.array(Recipient).max(20).default([]),
    giftMessage: z.string().trim().max(140).optional(),
    occasion: z.enum(OCCASIONS).optional(),
    dueDate: zDate.optional(),
    note: z.string().trim().max(280).optional(),
  })
  .strict();
export type BookingInputDto = z.infer<typeof BookingInput>;

export const CareInput = z.object({ step: z.enum(CARE_STEPS), done: z.boolean() }).strict();
export type CareInputDto = z.infer<typeof CareInput>;

export const AcceptInput = z
  .object({
    dueDate: zDate.optional(),
    madeBy: z.string().trim().min(2).max(80).optional(),
    note: z.string().trim().max(280).optional(),
  })
  .strict();
export type AcceptInputDto = z.infer<typeof AcceptInput>;

export const DeclineInput = z.object({ note: z.string().trim().max(280).optional() }).strict();
export type DeclineInputDto = z.infer<typeof DeclineInput>;

export const ProgressInput = z
  .object({
    photoUrl: zPhoto,
    note: z.string().trim().max(280).optional(),
  })
  .strict();
export type ProgressInputDto = z.infer<typeof ProgressInput>;

export const AwardInput = z
  .object({
    businessId: zUuid,
    competition: localized(2, 80),
    category: localized(2, 40),
    place: z.number().int().min(1).max(50),
    seasonYear: z.number().int().min(2000).max(2100),
    sourceUrl: zHttpsUrl.optional(),
    validUntil: zDate.optional(),
  })
  .strict();
export type AwardInputDto = z.infer<typeof AwardInput>;

export const PublicOffersQuery = z.object({
  kind: z.enum(SEASON_KINDS).optional(),
  regionId: zUuid.optional(),
  limit: zQueryInt(1, 50).default(30),
});
export type PublicOffersQueryDto = z.infer<typeof PublicOffersQuery>;

export const AwardsQuery = z.object({
  regionId: zUuid.optional(),
  category: z.string().trim().min(2).max(40).optional(),
  limit: zQueryInt(1, 100).default(50),
});
export type AwardsQueryDto = z.infer<typeof AwardsQuery>;

export const BookingsQuery = z.object({
  offerId: zUuid.optional(),
  status: z.enum(['BOOKED', 'ACCEPTED', 'READY', 'DELIVERED', 'CANCELLED', 'DECLINED']).optional(),
  limit: zQueryInt(1, 100).default(100),
});
export type BookingsQueryDto = z.infer<typeof BookingsQuery>;
