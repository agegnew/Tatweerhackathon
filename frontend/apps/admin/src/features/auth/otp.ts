// The one-time code calls shared by sign-in and the step-up check. The demo inbox answers only on demo servers
// (404 elsewhere); its code is shown solely in the existing "Use this code" demo flow and never logged or stored.
import { getDevOtp } from '@liwa/api-client';
import { api } from '@/core/api';

export const TERMS_VERSION = '2026-12-01';
/** Session storage key of the identifier used to sign in (prefills the step-up check; cleared on sign-out). */
export const IDENTIFIER_KEY = 'liwa.admin.identifier';

export function channelOf(identifier: string): 'EMAIL' | 'PHONE' {
  return identifier.includes('@') ? 'EMAIL' : 'PHONE';
}

export function looksValid(identifier: string): boolean {
  const v = identifier.trim();
  if (v.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  return /^\+?[\d\s-]{8,16}$/.test(v);
}

export interface OtpChallenge {
  challengeId: string;
  expiresAt: string;
  retryAfterSeconds: number;
}

export async function requestOtp(identifier: string, purpose: 'LOGIN' | 'STEP_UP'): Promise<OtpChallenge> {
  const res = await api.post<{ data: OtpChallenge }>(
    '/auth/otp/request',
    { identifier: identifier.trim(), channel: channelOf(identifier), purpose },
    { quiet: true },
  );
  return res.data;
}

/** The demo inbox code, or null on servers without it. */
export async function demoCodeFor(destination: string): Promise<string | null> {
  try {
    const res = await getDevOtp(destination.trim(), { quiet: true });
    return res.data.code;
  } catch {
    return null;
  }
}

export async function verifyOtp(challengeId: string, code: string, locale: 'en' | 'ar'): Promise<void> {
  await api.post('/auth/otp/verify', { challengeId, code: code.trim(), termsVersion: TERMS_VERSION, locale }, { quiet: true });
}

export function rememberIdentifier(identifier: string): void {
  try {
    sessionStorage.setItem(IDENTIFIER_KEY, identifier.trim());
  } catch {
    // Storage blocked: the step-up check will ask for it.
  }
}

export function rememberedIdentifier(): string {
  try {
    return sessionStorage.getItem(IDENTIFIER_KEY) ?? '';
  } catch {
    return '';
  }
}
