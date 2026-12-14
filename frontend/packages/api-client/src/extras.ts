// Hand-typed routes that the generated contract does not describe (yet), plus thin typed wrappers over a few contract
// operations. Keep this file small: when an endpoint lands in openapi.yaml, run `pnpm api:generate`, type its wrapper
// from the contract (or switch callers to `api.call('<operationId>')`) and delete its hand-written block here.
//
// - Admin impact (getRegionalImpact), admin business directory/detail (listRegionBusinesses, getRegionBusiness) and the
//   dev invitation inbox (getDevInvitationInboxLatest) are in the contract: their types come from ./generated, never
//   from here (the root types RegionalImpact, AdminBusiness, BusinessStatusChange, AdminBusinessDetail are exported by
//   the package index from the generated schema).
// - Demo payment/refund simulator, dev OTP inbox, privacy requests, media upload PUT: real routes outside the contract
//   (platform-fe.md §5.6, gap G4).
import { api, type ApiClient } from './client';
import { ApiError, isAbortError } from './errors';
import type { AdminBusiness, AdminBusinessDetail, Business, BusinessStatusChange, RegionalImpact, Refund, Verification } from './generated/schema';
import type { One, OpData, OpQuery, Page, RequestOptions } from './types';

type Client = Pick<ApiClient, 'get' | 'post' | 'request' | 'call'>;
const enc = encodeURIComponent;

// ---------------------------------------------------------------------------------------------------------------
// Admin: regional impact (contract op getRegionalImpact) — permission region.analytics.read
// ---------------------------------------------------------------------------------------------------------------

/** One row per local calendar day of the window (gap-filled). */
export type RegionalImpactDay = RegionalImpact['days'][number];

/** `from`/`to` are ISO instants with offset (use regionWindow() from @liwa/utils); the window is at most 366 days. */
export function getRegionalImpact(
  regionId: string,
  window: { from: string; to: string },
  o: RequestOptions = {},
  client: Client = api,
): Promise<One<RegionalImpact>> {
  return client.call('getRegionalImpact', { ...o, path: { regionId }, query: { from: window.from, to: window.to } });
}

// ---------------------------------------------------------------------------------------------------------------
// Admin: business directory (contract ops listRegionBusinesses, getRegionBusiness) — region.businesses.verify OR .suspend
// ---------------------------------------------------------------------------------------------------------------

export type BusinessStatus = Business['status'];
export type VerificationStatus = Verification['status'];
/** The latest verification submission on an AdminBusiness. */
export type VerificationSummary = NonNullable<AdminBusiness['latestVerification']>;
export type BusinessStatusEvent = BusinessStatusChange['event'];
/** status, verificationStatus (e.g. DRAFT + NEEDS_INFORMATION = "changes requested"), q, cursor, limit. */
export type AdminBusinessQuery = NonNullable<OpQuery<'listRegionBusinesses'>>;

export function listAdminBusinesses(
  regionId: string,
  query: AdminBusinessQuery = {},
  o: RequestOptions = {},
  client: Client = api,
): Promise<Page<AdminBusiness>> {
  return client.call('listRegionBusinesses', { ...o, path: { regionId }, query });
}

export function getAdminBusiness(
  regionId: string,
  businessId: string,
  o: RequestOptions = {},
  client: Client = api,
): Promise<One<AdminBusinessDetail>> {
  return client.call('getRegionBusiness', { ...o, path: { regionId, businessId } });
}

// ---------------------------------------------------------------------------------------------------------------
// Dev/demo only (404 unless APP_ENV is local/demo with the dev inbox and DEMO_FEATURES_ENABLED=true)
// ---------------------------------------------------------------------------------------------------------------

/** Contract getDevInvitationInboxLatest; `acceptPath` is `/business/invite/{token}` (open it with a plain <a href>). */
export type DevInvitationMessage = OpData<'getDevInvitationInboxLatest'>;

/** Latest team invitation sent to an email/phone (demo stand-in for the invitee's inbox). Never log the token. */
export function getDevInvitation(destination: string, o: RequestOptions = {}, client: Client = api): Promise<One<DevInvitationMessage>> {
  return client.call('getDevInvitationInboxLatest', { ...o, query: { destination } });
}

export interface DevOtpMessage {
  destination: string;
  purpose: string;
  code: string;
  expiresAt: string;
}

/** Latest sign-in code sent to a demo identity. Only for the demo "Use this code" helper; never log it. */
export function getDevOtp(destination: string, o: RequestOptions = {}, client: Client = api): Promise<One<DevOtpMessage>> {
  return client.get('/dev/otp-inbox/latest', { ...o, query: { destination } });
}

/** AirPay simulator: settle a PROVIDER_CARD attempt as the payer (201 with the webhook result). 409 PAYMENT_NOT_STARTED. */
export function completeSimulatedPayment(
  attemptId: string,
  outcome: 'SUCCEEDED' | 'FAILED' | 'CANCELLED',
  o: RequestOptions = {},
  client: Client = api,
): Promise<One<unknown>> {
  return client.post(`/demo/payment-simulator/attempts/${enc(attemptId)}/complete`, { outcome }, o);
}

/** Refund simulator: settle a provider refund (merchant test tools). Returns the refund. */
export function completeSimulatedRefund(
  refundId: string,
  outcome: 'SUCCEEDED' | 'FAILED',
  o: RequestOptions = {},
  client: Client = api,
): Promise<One<Refund>> {
  return client.post(`/demo/payment-simulator/refunds/${enc(refundId)}/complete`, { outcome }, o);
}

// ---------------------------------------------------------------------------------------------------------------
// Privacy requests (GET /v1/me/privacy-requests[/{id}]); creating one is the contract op `requestPrivacyAction`.
// ---------------------------------------------------------------------------------------------------------------

export interface PrivacyRequest {
  id: string;
  kind: 'EXPORT' | 'DELETE';
  status: 'REQUESTED' | 'VERIFYING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';
  createdAt: string;
  completedAt?: string;
  /** EXPORT only: downloadable until this instant. */
  exportAvailableUntil?: string;
  /** EXPORT only: the document existed and has been destroyed. */
  exportExpired?: boolean;
}

/** Own requests, newest first (max 20). The list is in `data` (no paging). */
export function listPrivacyRequests(o: RequestOptions = {}, client: Client = api): Promise<{ data: PrivacyRequest[] }> {
  return client.get('/me/privacy-requests', o);
}

export function getPrivacyRequest(requestId: string, o: RequestOptions = {}, client: Client = api): Promise<One<PrivacyRequest>> {
  return client.get(`/me/privacy-requests/${enc(requestId)}`, o);
}

/** Same-origin URL of a completed export (needs a recent sign-in code; 410 after its expiry). Use as a download link. */
export function privacyExportUrl(requestId: string, baseUrl = '/v1'): string {
  return `${baseUrl}/me/privacy-requests/${enc(requestId)}/export`;
}

// ---------------------------------------------------------------------------------------------------------------
// Media upload: PUT the bytes to the intent's upload URL (no CSRF, no cookies needed), then call completeUpload.
// ---------------------------------------------------------------------------------------------------------------

/**
 * Upload a file to the URL from `createUploadIntent`. The URL is rewritten to the current origin when it points at
 * `/v1/...`, so it also works on the business (:3001) and admin (:3002) dev ports and behind the edge proxy.
 */
export async function uploadToIntent(
  intent: { uploadUrl: string; requiredHeaders?: Record<string, string> },
  file: Blob,
  o: { signal?: AbortSignal } = {},
): Promise<void> {
  let target = intent.uploadUrl;
  if (typeof location !== 'undefined') {
    const u = new URL(intent.uploadUrl, location.href);
    if (u.pathname.startsWith('/v1/')) target = `${u.pathname}${u.search}`;
  }
  const headers: Record<string, string> = { ...(intent.requiredHeaders ?? {}) };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type') && file.type) headers['content-type'] = file.type;
  let res: Response;
  try {
    res = await fetch(target, { method: 'PUT', body: file, headers, credentials: 'same-origin', signal: o.signal });
  } catch (err) {
    if (o.signal?.aborted || isAbortError(err)) throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Liwa could not be reached. Check your connection and try again.');
  }
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = `Upload failed (${res.status})`;
    let requestId = res.headers.get('x-request-id') ?? undefined;
    try {
      const j = (await res.json()) as { error?: { code?: string; message?: string; requestId?: string } };
      code = j.error?.code ?? code;
      message = j.error?.message ?? message;
      requestId = j.error?.requestId ?? requestId;
    } catch {
      // Not JSON: keep the HTTP status code.
    }
    throw new ApiError(res.status, code, message, { requestId });
  }
}
