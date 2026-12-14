'use client';

// Rule summary (deterministic text from the rules, never AI) and the device-local draft store (until G4 lets the API
// list and read regional drafts).
import type { Challenge, ChallengeRules } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { formatAed } from '@liwa/utils';
import { useWhen } from '@/core/format';
import { challengesCopy } from './copy';

export function useRuleSummary() {
  const t = useT(challengesCopy);
  const { locale } = useLocale();
  const w = useWhen();
  return (rules: Partial<ChallengeRules>, startsAt: string | null, endsAt: string | null): string => {
    const kinds = (rules.eligibleStampKinds ?? []).map((k) => t(`summary.kind.${k}`)).join(t('summary.or'));
    const target = rules.targetCount ?? 0;
    let s = t('summary.collect', { count: target, kinds });
    if (rules.minimumDistinctBusinesses) s += t('summary.distinct', { count: rules.minimumDistinctBusinesses });
    if (rules.eligibleBusinessIds && rules.eligibleBusinessIds.length > 0) s += t('summary.listed', { count: rules.eligibleBusinessIds.length });
    if (startsAt && endsAt) s += t('summary.window', { from: w.day(startsAt, true), to: w.day(endsAt, true), zone: w.zoneLabel });
    else s += '.';
    const parts = [s];
    if (rules.eligibleStampKinds?.includes('PURCHASE') && rules.minimumNetMerchandiseMinor)
      parts.push(t('summary.minSpend', { amount: formatAed(rules.minimumNetMerchandiseMinor, locale) }));
    const assurance = (rules.allowedAssurance ?? []).map((a) => t(`summary.assurance.${a}`));
    if (assurance.length > 0) {
      const list = assurance.length > 1 ? `${assurance.slice(0, -1).join(locale === 'ar' ? '، ' : ', ')}${t('summary.and')}${assurance[assurance.length - 1]}` : assurance[0];
      parts.push(t('summary.counts', { list }));
    }
    parts.push(rules.allowHistoricalStamps ? t('summary.historicalYes') : t('summary.historicalNo'));
    return parts.join(' ');
  };
}

export function useChallengeTitle() {
  const { locale } = useLocale();
  return (c: Pick<Challenge, 'title'>) => pickText(c.title, locale);
}

// ---------- Drafts kept on this device ----------

const draftsKey = (regionId: string) => `liwa.admin.${regionId}.challengeDrafts`;

export function readDrafts(regionId: string): Challenge[] {
  try {
    const raw = localStorage.getItem(draftsKey(regionId));
    const list = raw ? (JSON.parse(raw) as Challenge[]) : [];
    return Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveDraft(regionId: string, draft: Challenge): void {
  try {
    const list = readDrafts(regionId).filter((c) => c.id !== draft.id);
    localStorage.setItem(draftsKey(regionId), JSON.stringify([draft, ...list].slice(0, 20)));
  } catch {
    // Storage full or blocked: the draft only lives in this page.
  }
}

export function removeDraft(regionId: string, id: string): void {
  try {
    localStorage.setItem(draftsKey(regionId), JSON.stringify(readDrafts(regionId).filter((c) => c.id !== id)));
  } catch {
    // Nothing to remove.
  }
}
