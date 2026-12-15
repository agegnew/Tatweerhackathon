'use client';

// Small shared pieces of the programs area: the Simulated chip (dashed, never the green "Live" look), the Demo data
// banner, server warnings rendered from their stable codes (en + ar, no English-string matching), business names for
// ids (public list of the region's verified businesses), and copy-to-clipboard.
import { useCallback, useMemo } from 'react';
import type { Business, LocalizedText } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { Banner, Notice, StatusChip, toast } from '@liwa/ui';
import { IconInfo } from '@liwa/ui/icons';
import { fetchAll } from '@/core/api';
import { useRegion } from '@/core/region';
import { useQuery } from '@/core/use-query';
import { knownBusinessName, rememberBusinesses } from '@/features/businesses';
import { programsCopy } from './copy';
import s from './programs.module.css';

/** "Simulated" chip with the "No real money moved" explanation (visible to screen readers, tooltip on desktop). */
export function SimulatedBadge({ size = 's' }: { size?: 's' | 'm' }) {
  const t = useT(programsCopy);
  return (
    <span className={s.simBadge} title={t('simulatedTip')}>
      <StatusChip tone="simulated" label={t('simulated')} size={size} />
      <span className={s.srOnly}>{t('simulatedTip')}</span>
    </span>
  );
}

/** Slim top banner when the numbers include synthetic demo businesses. */
export function DemoDataBanner() {
  const t = useT(programsCopy);
  return (
    <Banner tone="info" icon={<IconInfo size={18} />} className={s.demoBanner}>
      {t('demoData')}
    </Banner>
  );
}

export type WarningCode = 'DEMO_BUSINESSES' | 'SIMULATED' | 'UNCLAIMED_GUESTS' | 'SMALL_NUMBERS' | 'NO_SALES';

/** Server warnings, one notice per code, in the server's order. `guestOrders` fills the guest count when known. */
export function WarningNotices({ codes, guestOrders, skip = [] }: { codes: readonly string[] | undefined; guestOrders?: number; skip?: readonly string[] }) {
  const t = useT(programsCopy);
  const shown = (codes ?? []).filter((c) => !skip.includes(c));
  if (shown.length === 0) return null;
  return (
    <ul className={s.warnings} aria-label={t('warn.title')}>
      {shown.map((code) => {
        let text: string;
        if (code === 'UNCLAIMED_GUESTS')
          text = guestOrders && guestOrders > 0 ? t('warn.UNCLAIMED_GUESTS', { count: guestOrders }) : t('warn.UNCLAIMED_GUESTS_PLAIN');
        else if (code === 'DEMO_BUSINESSES' || code === 'SIMULATED' || code === 'SMALL_NUMBERS' || code === 'NO_SALES') text = t(`warn.${code}`);
        else return null;
        return (
          <li key={code}>
            <Notice tone={code === 'SIMULATED' || code === 'DEMO_BUSINESSES' ? 'info' : 'neutral'}>{text}</Notice>
          </li>
        );
      })}
    </ul>
  );
}

export interface NameOf {
  (businessId: string): { text: string; lang: 'en' | 'ar'; fallback: boolean };
}

/** Names of the region's verified businesses (public list, up to 300). Unknown ids read "Business …1234". */
export function useBusinessNames(): { list: Business[]; loading: boolean; error: unknown; reload: () => void; nameOf: NameOf } {
  const t = useT(programsCopy);
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const q = useQuery<Business[]>(`programs-biz:${regionId}`, async (signal) => {
    const list = await fetchAll<Business>('/businesses', { regionId, limit: 100 }, { signal, maxPages: 3 });
    rememberBusinesses(list);
    return list;
  });
  const data = q.data;
  const nameOf = useCallback<NameOf>(
    (id) => {
      const fromList: LocalizedText | undefined = data?.find((b) => b.id === id)?.name ?? knownBusinessName(id);
      const picked = pickText(fromList, locale);
      if (picked.text) return picked;
      return { text: t('unknownBusiness', { suffix: id.slice(-4) }), lang: locale, fallback: false };
    },
    [data, locale, t],
  );
  return useMemo(() => ({ list: data ?? [], loading: q.loading, error: q.error, reload: q.reload, nameOf }), [data, q.loading, q.error, q.reload, nameOf]);
}

/** A merchant or campaign name with the small "EN" tag when the Arabic text is missing. */
export function NameText({ value }: { value: { text: string; lang: 'en' | 'ar'; fallback: boolean } }) {
  const t = useT(programsCopy);
  return (
    <>
      <bdi lang={value.lang}>{value.text}</bdi>
      {value.fallback && value.lang === 'en' && (
        <span className={s.enTag} title={t('enTagLabel')} aria-label={t('enTagLabel')}>
          {t('enTag')}
        </span>
      )}
    </>
  );
}

/** Copy text, with a fallback for browsers without the async clipboard (plain-http LAN demo). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** copyText + a toast either way. */
export function useCopy() {
  const t = useT(programsCopy);
  return useCallback(
    async (text: string, done: string) => {
      const ok = await copyText(text);
      if (ok) toast.success(done);
      else toast.info(t('copyFailed'));
      return ok;
    },
    [t],
  );
}
