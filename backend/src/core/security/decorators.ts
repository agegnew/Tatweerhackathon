import { SetMetadata } from '@nestjs/common';

export const AUTH_REQUIREMENT = 'liwa:auth';
export const SKIP_CSRF = 'liwa:skip-csrf';
export const RECENT_AUTH = 'liwa:recent-auth';

export type AuthRequirement = 'user' | 'actor';

/** Requires an authenticated (OTP-verified) user session: 401 SESSION_REQUIRED otherwise. */
export const RequireUser = () => SetMetadata(AUTH_REQUIREMENT, 'user' satisfies AuthRequirement);
/** Requires a user session or a bound guest session. */
export const RequireActor = () => SetMetadata(AUTH_REQUIREMENT, 'actor' satisfies AuthRequirement);
/** Requires the user session to have verified an OTP recently (LOGIN or STEP_UP). Implies RequireUser. */
export const RecentAuth = () => SetMetadata(RECENT_AUTH, true);
/** Exempts a mutation from CSRF (only for non-browser callers authenticated otherwise, e.g. signed webhooks). */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF, true);
