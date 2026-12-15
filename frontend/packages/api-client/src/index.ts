// @liwa/api-client: types generated from docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml (`pnpm api:generate`)
// plus a small same-origin transport. Business and admin use it; the customer app keeps its own src/core/api.ts.
//
//   import { api, ApiError, newIdempotencyKey, type Business } from '@liwa/api-client';
//   const { data } = await api.get<{ data: Business }>(`/businesses/${id}/management`);
//   await api.call('updateBusiness', { path: { businessId }, body, ifMatch: business.version });
//   await api.post(`/businesses/${id}/checkouts`, body, { idempotencyKey });
//
// Wire the app hooks once (providers): api.configure({ onUnauthenticated, onForbidden, onNetwork }).
export { api, createApiClient, newIdempotencyKey } from './client';
export type { ApiClient, ApiClientOptions, RequestInitExtra, ResponseMeta } from './client';
export { ApiError, isAbortError, isApiError, parseRetryAfter } from './errors';
export type { ApiErrorDetail, ApiErrorInit } from './errors';
export { operations } from './generated/operations';
export type { IfMatchOptionalOperationId } from './generated/operations';
export type {
  CallArgs,
  CallOptions,
  IdempotentOperationId,
  IfMatchRequiredOperationId,
  One,
  OperationId,
  OpBody,
  OpData,
  OpItem,
  OpPath,
  OpQuery,
  OpResponse,
  Page,
  RequestOptions,
} from './types';
export { branchScope, can, canAny, inBranchScope, membershipFor, regionGrantFor } from './access';
export type { RegionMembership } from './access';
export * from './extras';

// Contract types: Business, Branch, Product, Variant, Checkout, Order, Receipt, Refund, Stamp, Passport, Challenge,
// RewardGrant, Campaign, Settlement, AnalyticsReport, AccessContext, Membership, User, LocalizedText, …
export type * from './generated/schema';
// `Error` and `Event` shadow DOM globals when imported by name; these aliases avoid that.
export type { Error as ErrorEnvelope, Event as LiwaEvent } from './generated/schema';
export type { components, operations as ContractOperations, paths } from './generated/schema';
