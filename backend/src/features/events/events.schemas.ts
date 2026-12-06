import { z } from 'zod';
import { zMinor } from '../../core/http/zod.pipe';
import { checkWindow, LocalizedText, requiredPlainText, zCursor, zInstant, zLimit, zPublicUrl } from '../live-liwa/content.schemas';

export const EVENT_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'ENDED'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** An event (e.g. a festival season) may span at most this many days. */
export const MAX_EVENT_DURATION_DAYS = 180;
/** Events may be announced at most this far ahead. */
export const MAX_EVENT_SCHEDULE_AHEAD_DAYS = 730;

export const Coordinates = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/**
 * OpenAPI EventInput (create, and full replacement of the editable fields on PATCH). Schedule rules:
 * instants carry an explicit offset, ends after starts, bounded duration and horizon. Publication rules
 * (location, organizer eligibility, not already over) are checked by the service; a draft may be incomplete.
 * `status` drives the lifecycle: create DRAFT|PUBLISHED; update may publish a draft or cancel; ENDED is
 * set automatically when the event is over.
 */
export const EventInput = z
  .strictObject({
    businessId: z.uuid().optional(),
    branchId: z.uuid().optional(),
    title: LocalizedText,
    description: LocalizedText,
    startsAt: zInstant,
    endsAt: zInstant,
    priceMinor: zMinor.optional(),
    bookingUrl: zPublicUrl.optional(),
    status: z.enum(EVENT_STATUSES).optional(),
    publicAddress: requiredPlainText(2000).optional(),
    coordinates: Coordinates.optional(),
  })
  .superRefine((v, ctx) =>
    checkWindow(ctx, v.startsAt, v.endsAt, { maxDays: MAX_EVENT_DURATION_DAYS, aheadDays: MAX_EVENT_SCHEDULE_AHEAD_DAYS, noun: 'event' }),
  );
export type EventInputDto = z.infer<typeof EventInput>;

/** listEvents query: optional region and lower bound (events still running at/after `from`, never past ones). */
export const ListEventsQuery = z.strictObject({
  regionId: z.uuid().optional(),
  from: zInstant.optional(),
  cursor: zCursor,
  limit: zLimit,
});
export type ListEventsQueryDto = z.infer<typeof ListEventsQuery>;
