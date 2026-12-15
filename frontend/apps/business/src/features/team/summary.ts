// "Can: start sales, confirm cash or card payments, … +3 more": the plain-words line under a member.
import { sortPermissions } from '@/core/permissions';

export const SUMMARY_LIMIT = 6;

export function summaryPermissions(perms: Iterable<string>): { shown: string[]; more: number } {
  const all = sortPermissions([...perms].filter((x) => x !== 'business.read'));
  return { shown: all.slice(0, SUMMARY_LIMIT), more: Math.max(0, all.length - SUMMARY_LIMIT) };
}

/** Email, or a phone with at least 7 digits (UAE 05X… accepted; the API normalises it). */
export function looksLikeContact(value: string): boolean {
  const v = value.trim();
  if (v.length < 3 || v.length > 320) return false;
  if (v.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  return /^\+?[\d\s()-]+$/.test(v) && v.replace(/\D/g, '').length >= 7;
}
