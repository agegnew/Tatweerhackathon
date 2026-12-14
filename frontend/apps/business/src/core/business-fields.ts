// Client-side checks for the business profile fields (onboarding and profile). They mirror the API rules so the
// person sees the problem next to the field before sending; the API still validates everything.
import type { Business, LocalizedText } from '@liwa/api-client';

export const NAME_MAX = 80; // API allows 4000; a shop name longer than 80 characters breaks every card.
export const ABOUT_MAX = 600; // API allows 4000; visitors read a short paragraph.

export interface ContactDraft {
  phone: string;
  email: string;
  website: string;
}

export type ContactError = 'phone' | 'email' | 'website';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9 ()-]{7,30}$/;

export function contactErrors(c: ContactDraft): Partial<Record<ContactError, true>> {
  const out: Partial<Record<ContactError, true>> = {};
  const phone = c.phone.trim();
  const email = c.email.trim();
  const website = c.website.trim();
  if (phone && (phone.length > 30 || !PHONE.test(phone))) out.phone = true;
  if (email && (email.length > 320 || !EMAIL.test(email))) out.email = true;
  if (website) {
    try {
      const u = new URL(website);
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || website.length > 1000) out.website = true;
    } catch {
      out.website = true;
    }
  }
  return out;
}

/** The whole publicContact object (the API replaces it as a whole: an omitted field is removed). */
export function contactBody(c: ContactDraft): NonNullable<Business['publicContact']> {
  const out: NonNullable<Business['publicContact']> = {};
  if (c.phone.trim()) out.phone = c.phone.trim();
  if (c.email.trim()) out.email = c.email.trim();
  if (c.website.trim()) out.website = c.website.trim();
  return out;
}

export function contactDraft(b: Pick<Business, 'publicContact'> | null | undefined): ContactDraft {
  return { phone: b?.publicContact?.phone ?? '', email: b?.publicContact?.email ?? '', website: b?.publicContact?.website ?? '' };
}

/**
 * `{ en, ar }` for the API. Always send both sides of a changed group: a missing `ar` erases the Arabic text.
 * Returns undefined when English is empty (an optional text the person left out).
 */
export function localizedBody(en: string, ar: string): LocalizedText | undefined {
  const e = en.trim();
  const a = ar.trim();
  if (!e) return undefined;
  return a ? { en: e, ar: a } : { en: e };
}
