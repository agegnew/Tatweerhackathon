// Event DTO (events.service.ts toEventDto). The public list holds only PUBLISHED, not hidden events that have not
// ended, sorted by start; the single read also returns CANCELLED and ENDED events that were once public.
// Named LiwaEvent so it never clashes with the DOM's Event type.
import type { LocalizedText } from '@/core/format';

export type EventStatus = 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'ENDED';

export interface LiwaEvent {
  id: string;
  regionId: string;
  /** A merchant event (or a regional event that features a business). Absent: a community event. */
  businessId?: string;
  /** A branch-only event carries no address or coordinates: resolve the branch through the map locations. */
  branchId?: string;
  title: LocalizedText;
  description: LocalizedText;
  startsAt: string;
  endsAt: string;
  /** Absent: say nothing about price (not "Free"). 0: "Free". */
  priceMinor?: number;
  /** An external page of the organizer. Liwa sells no tickets. */
  bookingUrl?: string;
  status: EventStatus;
  publicAddress?: string;
  coordinates?: { latitude: number; longitude: number };
}
