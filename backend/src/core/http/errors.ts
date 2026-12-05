export interface ErrorDetail {
  field?: string;
  code?: string;
  message?: string;
  [key: string]: unknown;
}

/**
 * Expected business/transport failure rendered as `{ error: { code, message, details?, requestId } }`.
 * Codes are the canonical API vocabulary (12-API-SPECIFICATION §4). Throwing inside a transaction rolls it back.
 */
export class DomainError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const Errors = {
  validation: (message = 'Request validation failed', details?: ErrorDetail[]) =>
    new DomainError(400, 'VALIDATION_ERROR', message, details),
  badRequest: (code: string, message: string, details?: ErrorDetail[]) => new DomainError(400, code, message, details),
  sessionRequired: () => new DomainError(401, 'SESSION_REQUIRED', 'Sign in to continue'),
  sessionExpired: () => new DomainError(401, 'SESSION_EXPIRED', 'Your session has expired; sign in again'),
  recentAuthRequired: () =>
    new DomainError(401, 'RECENT_AUTH_REQUIRED', 'Confirm your identity again (STEP_UP) to perform this action'),
  forbidden: (message = 'You do not have permission to perform this action', code = 'PERMISSION_DENIED') =>
    new DomainError(403, code, message),
  csrf: () => new DomainError(403, 'CSRF_INVALID', 'Missing or invalid CSRF token'),
  notFound: (message = 'Resource not found') => new DomainError(404, 'NOT_FOUND', message),
  conflict: (code: string, message: string, details?: ErrorDetail[]) => new DomainError(409, code, message, details),
  gone: (code: string, message: string) => new DomainError(410, code, message),
  versionConflict: (current?: number) =>
    new DomainError(412, 'VERSION_CONFLICT', 'The resource changed; re-fetch and resubmit', current ? [{ currentVersion: current }] : undefined),
  unprocessable: (code: string, message: string, details?: ErrorDetail[]) => new DomainError(422, code, message, details),
  rateLimited: (retryAfterSeconds: number) =>
    new DomainError(429, 'RATE_LIMITED', 'Too many requests; try again later', [{ retryAfterSeconds }], {
      'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))),
    }),
  unavailable: (code = 'PROVIDER_UNAVAILABLE', message = 'A required service is temporarily unavailable') =>
    new DomainError(503, code, message),
  featureDisabled: (feature: string) =>
    new DomainError(403, 'FEATURE_DISABLED', `${feature} is not enabled in this environment`),
};
