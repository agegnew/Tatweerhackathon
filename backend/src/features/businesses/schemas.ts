import { z } from 'zod';
import { HHMM } from './hours';

/** Request schemas mirroring OpenAPI (unknown fields rejected; status/verification/owner are not accepted). */
export const LocalizedText = z.strictObject({
  en: z.string().trim().min(1).max(4000),
  ar: z.string().trim().max(4000).optional(),
});

export const PublicContact = z.strictObject({
  phone: z.string().trim().min(1).max(30).optional(),
  email: z.email().max(320).optional(),
  website: z.url({ protocol: /^https?$/ }).max(1000).optional(),
});

export const BusinessCreate = z.strictObject({
  regionId: z.uuid(),
  name: LocalizedText,
  description: LocalizedText.optional(),
  category: z.string().trim().min(1).max(100),
  publicContact: PublicContact.optional(),
  logoMediaId: z.uuid().optional(),
  coverMediaId: z.uuid().optional(),
});

export const BusinessPatch = z.strictObject({
  name: LocalizedText.optional(),
  description: LocalizedText.optional(),
  category: z.string().trim().min(1).max(100).optional(),
  publicContact: PublicContact.optional(),
  logoMediaId: z.uuid().optional(),
  coverMediaId: z.uuid().optional(),
});

export const VerificationInput = z.strictObject({
  evidenceMediaIds: z.array(z.uuid()).max(10),
  producerType: z.string().trim().min(1).max(100),
  notes: z.string().max(4000).optional(),
});

const hhmm = z.string().max(5).regex(HHMM, 'Expected HH:MM (24-hour)');

export const HoursInterval = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  opensLocal: hhmm,
  closesLocal: hhmm,
  closesNextDay: z.boolean(),
});

export const BranchInput = z.strictObject({
  name: z.string().trim().min(1).max(200),
  kind: z.enum(['PERMANENT', 'TEMPORARY', 'PICKUP']),
  publicAddress: z.string().trim().max(1000),
  coordinates: z.strictObject({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  timezone: z.string().min(1).max(100),
  validFrom: z.iso.datetime({ offset: true }).optional(),
  validUntil: z.iso.datetime({ offset: true }).optional(),
  hours: z.array(HoursInterval).max(30),
  status: z.enum(['ACTIVE', 'HIDDEN', 'CLOSED']).optional(),
});

export const BranchExceptionInput = z.strictObject({
  localDate: z.iso.date(),
  closed: z.boolean(),
  intervals: z
    .array(z.strictObject({ opensLocal: hhmm, closesLocal: hhmm, closesNextDay: z.boolean() }))
    .max(10),
  reason: z.string().trim().max(500).optional(),
});
