import type { Row } from '../../core/database/db';
import { DateException, isOpenAt, WeeklyInterval } from './hours';

export type BusinessStatus = 'DRAFT' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'ARCHIVED';

export interface LocalizedText {
  en: string;
  ar?: string;
}

export interface PublicContact {
  phone?: string;
  email?: string;
  website?: string;
}

/** OpenAPI `PublicMedia` for a business logo or cover: approved derivative only, alt text falls back to the name. */
export interface BusinessMediaDto {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  altText: LocalizedText;
  durationSeconds?: number;
}

/** OpenAPI `Business`. Never carries owner identity, memberships, verification evidence or notes. */
export interface BusinessDto {
  id: string;
  regionId: string;
  slug: string;
  name: LocalizedText;
  description?: LocalizedText;
  category: string;
  status: BusinessStatus;
  version: number;
  publicContact: PublicContact;
  ratingAverage: number | null;
  ratingCount: number;
  isDemo?: true;
  /**
   * Storefront and management reads (getBusiness, getManagedBusiness and the owner's commands) always carry these:
   * the approved logo/cover of this business, or null when none is set or it is not (or no longer) publishable.
   * Regional admin projections omit them.
   */
  logo?: BusinessMediaDto | null;
  cover?: BusinessMediaDto | null;
}

/** OpenAPI `Verification`. Evidence references are private media ids: owner and assigned admins only. */
export interface VerificationDto {
  id: string;
  businessId: string;
  submittedAt: string;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION';
  evidenceMediaIds: string[];
  reason?: string;
  reviewedAt?: string;
  business?: BusinessDto;
}

/** Latest verification submission of a business, as shown in the regional business list. */
export interface VerificationSummaryDto {
  id: string;
  status: VerificationDto['status'];
  submittedAt: string;
  reviewedAt?: string;
}

/** OpenAPI `AdminBusiness`: a business of any status, as region staff see it in the business list (no owner identity). */
export interface AdminBusinessDto extends BusinessDto {
  createdAt: string;
  latestVerification?: VerificationSummaryDto;
}

export type BusinessStatusEvent =
  | 'CREATED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'NEEDS_INFORMATION'
  | 'SUSPENDED'
  | 'REINSTATED'
  | 'ARCHIVED';

/** One regulated status change of a business, from the audit trail (newest first in AdminBusinessDetail). */
export interface BusinessStatusChangeDto {
  event: BusinessStatusEvent;
  fromStatus?: BusinessStatus;
  toStatus: BusinessStatus;
  reason?: string;
  at: string;
  verificationId?: string;
}

/** OpenAPI `AdminBusinessDetail`: everything a reviewer or region admin needs to decide about one business. */
export interface AdminBusinessDetailDto {
  business: AdminBusinessDto;
  /** Why the business is in its current state: the suspension, rejection, change-request or archive reason. */
  statusReason?: string;
  statusChangedAt?: string;
  statusHistory: BusinessStatusChangeDto[];
  /** Every submission, newest first (evidence ids are private references for verification review). */
  verifications: VerificationDto[];
  /** Every branch in any status (management projection). */
  branches: BranchDto[];
  counts: { activeProducts: number; openReports: number; openSupportCases: number };
}

export interface BranchDto {
  id: string;
  businessId: string;
  name: string;
  kind: 'PERMANENT' | 'TEMPORARY' | 'PICKUP';
  publicAddress: string;
  coordinates: { latitude: number; longitude: number };
  timezone: string;
  validFrom?: string;
  validUntil?: string;
  hours: WeeklyInterval[];
  status: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
  version: number;
  isOpenNow: boolean;
}

/**
 * Business projection. Ratings read PUBLISHED rows of the reviews table directly: a read-only public
 * projection allowed by the module-boundary rule (guide §3.2); the reviews feature owns those rows.
 */
export const BUSINESS_SELECT = `
  SELECT b.id, b.region_id, b.slug, b.name_en, b.name_ar, b.description_en, b.description_ar, b.category, b.status,
         b.version, b.public_contact, b.is_demo, b.logo_media_id, b.cover_media_id, rt.rating_count, rt.rating_average
    FROM businesses b
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS rating_count, round(avg(rv.rating)::numeric, 2)::float8 AS rating_average
        FROM reviews rv WHERE rv.business_id = b.id AND rv.status = 'PUBLISHED'
    ) rt ON true`;

export function localized(en: string | null | undefined, ar: string | null | undefined): LocalizedText | undefined {
  if (!en) return undefined;
  return ar ? { en, ar } : { en };
}

export function toBusinessDto(r: Row): BusinessDto {
  const dto: BusinessDto = {
    id: r.id,
    regionId: r.region_id,
    slug: r.slug,
    name: localized(r.name_en, r.name_ar)!,
    category: r.category,
    status: r.status,
    version: r.version,
    publicContact: (r.public_contact ?? {}) as PublicContact,
    ratingAverage: r.rating_count ? Number(r.rating_average) : null,
    ratingCount: r.rating_count ?? 0,
  };
  const description = localized(r.description_en, r.description_ar);
  if (description) dto.description = description;
  if (r.is_demo) dto.isDemo = true;
  return dto;
}

export function toVerificationDto(r: Row, business?: BusinessDto): VerificationDto {
  const dto: VerificationDto = {
    id: r.id,
    businessId: r.business_id,
    submittedAt: new Date(r.created_at).toISOString(),
    status: r.status,
    evidenceMediaIds: Array.isArray(r.evidence_refs) ? (r.evidence_refs as string[]) : [],
  };
  if (r.reason) dto.reason = r.reason;
  if (r.reviewed_at) dto.reviewedAt = new Date(r.reviewed_at).toISOString();
  if (business) dto.business = business;
  return dto;
}

export function branchSelect(extraColumns = ''): string {
  return `
  SELECT br.id, br.business_id, br.region_id, br.name, br.kind, br.public_address, br.timezone, br.valid_from, br.valid_until,
         br.status, br.version, ST_Y(br.location::geometry) AS latitude, ST_X(br.location::geometry) AS longitude${extraColumns ? `, ${extraColumns}` : ''}
    FROM branches br`;
}

export function hhmm(t: string): string {
  return String(t).slice(0, 5);
}

export function toBranchDto(r: Row, hours: WeeklyInterval[], exceptions: DateException[], now = new Date()): BranchDto {
  const validFrom = r.valid_from ? new Date(r.valid_from) : null;
  const validUntil = r.valid_until ? new Date(r.valid_until) : null;
  const dto: BranchDto = {
    id: r.id,
    businessId: r.business_id,
    name: r.name,
    kind: r.kind,
    publicAddress: r.public_address,
    coordinates: { latitude: Number(r.latitude), longitude: Number(r.longitude) },
    timezone: r.timezone,
    hours,
    status: r.status,
    version: r.version,
    isOpenNow: isOpenAt({ now, timezone: r.timezone, status: r.status, validFrom, validUntil, hours, exceptions }),
  };
  if (validFrom) dto.validFrom = validFrom.toISOString();
  if (validUntil) dto.validUntil = validUntil.toISOString();
  return dto;
}
