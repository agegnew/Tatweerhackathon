'use client';

// Plain-words labels shared by the shell and the feature screens: permissions (never shown as raw strings),
// sections, categories, branch kinds and visibility.
import { useCallback } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { coreCopy, isKnownCategory } from './copy';
import { permissionKey, type SectionId } from './permissions';

type CoreT = ReturnType<typeof useCoreT>;
type CoreKey = Parameters<CoreT>[0];

export function useCoreT() {
  return useT(coreCopy);
}

/** "Start a sale" for `checkout.create`. Unknown permissions fall back to a readable form of the code. */
export function usePermissionLabel(): (permission: string) => string {
  const t = useCoreT();
  return useCallback(
    (p: string) => {
      const key = permissionKey(p);
      const out = t(key as CoreKey);
      return out === key ? p.replaceAll('.', ' ').replaceAll('_', ' ') : out;
    },
    [t],
  );
}

export function useSectionLabel(): (id: SectionId) => string {
  const t = useCoreT();
  return useCallback((id: SectionId) => t(`nav.${id}`), [t]);
}

/** Product category words (products carry a short free code such as COFFEE). */
const PRODUCT_CATEGORY: Record<string, { en: string; ar: string }> = {
  ART: { en: 'Art', ar: 'فن' },
  COFFEE: { en: 'Coffee', ar: 'قهوة' },
  CRAFTS: { en: 'Crafts', ar: 'حرف' },
  DATES: { en: 'Dates', ar: 'تمور' },
  HONEY: { en: 'Honey', ar: 'عسل' },
  POTTERY: { en: 'Pottery', ar: 'فخار' },
  SOAP: { en: 'Soap', ar: 'صابون' },
  SPICES: { en: 'Spices', ar: 'بهارات' },
  RIDE: { en: 'Rides', ar: 'جولات' },
  FALCONRY: { en: 'Falconry', ar: 'صقارة' },
  NIGHT: { en: 'Nights', ar: 'ليالي' },
  MEAL: { en: 'Meals', ar: 'وجبات' },
  SWEETS: { en: 'Sweets', ar: 'حلويات' },
  DRINKS: { en: 'Drinks', ar: 'مشروبات' },
};

/** Category label: a business category, a known product category, or a free-text code shown as words. */
export function useCategoryLabel(): (code: string | null | undefined) => string {
  const t = useCoreT();
  const { locale } = useLocale();
  return useCallback(
    (code) => {
      if (isKnownCategory(code)) return t(`category.${code}`);
      const word = code ? PRODUCT_CATEGORY[code] : undefined;
      if (word) return locale === 'ar' ? word.ar : word.en;
      if (code && /^[A-Z_]+$/.test(code)) return code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
      return code ?? '';
    },
    [t, locale],
  );
}
