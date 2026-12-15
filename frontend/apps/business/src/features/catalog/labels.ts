'use client';

// Label helpers of the catalog: translated category and unit names (custom ones shown as typed), the product name
// in the reading language, and API failures turned into one plain sentence.
import { useCallback } from 'react';
import type { Product } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { isApiError } from '@/core/api';
import { catalogCopy, PRODUCT_CATEGORIES, UNITS } from './copy';

export function useCatalogT() {
  return useT(catalogCopy);
}

export type CatalogT = ReturnType<typeof useCatalogT>;
export type CatalogKey = Parameters<CatalogT>[0];

export const isKnownCategory = (v: string): v is (typeof PRODUCT_CATEGORIES)[number] => (PRODUCT_CATEGORIES as readonly string[]).includes(v);
export const isKnownUnit = (v: string): v is (typeof UNITS)[number] => (UNITS as readonly string[]).includes(v);

export function useCategoryText(): (code: string) => string {
  const t = useCatalogT();
  return useCallback((code: string) => (isKnownCategory(code) ? t(`category.${code}`) : code), [t]);
}

export function useUnitText(): (unit: string) => string {
  const t = useCatalogT();
  return useCallback((unit: string) => (isKnownUnit(unit) ? t(`unit.${unit}`) : unit), [t]);
}

/** The name in the reading language (Arabic when it exists), with its `lang`, plus the other language as a caption. */
export function useProductName(): (p: Pick<Product, 'name'>) => { text: string; lang: 'en' | 'ar'; other: string | null; otherLang: 'en' | 'ar' } {
  const { locale } = useLocale();
  return useCallback(
    (p) => {
      const ar = p.name.ar?.trim() || '';
      if (locale === 'ar' && ar) return { text: ar, lang: 'ar', other: p.name.en, otherLang: 'en' };
      return { text: p.name.en, lang: 'en', other: ar || null, otherLang: 'ar' };
    },
    [locale],
  );
}

/** One sentence for a failed catalog write (never the server's English message). */
export function useCatalogError(): (err: unknown) => string {
  const t = useCatalogT();
  return useCallback(
    (err: unknown) => {
      if (!isApiError(err)) return t('errors.generic');
      if (err.status === 0) return t('errors.offline');
      switch (err.code) {
        case 'PERMISSION_DENIED':
          return t('errors.permission');
        case 'VERSION_CONFLICT':
          return t('errors.changedElsewhere');
        case 'BUSINESS_NOT_OPERATIONAL':
          return t('errors.notOperational');
        case 'NO_ACTIVE_VARIANTS':
        case 'PRODUCT_NOT_SELLABLE':
          return t('errors.noActiveVariants');
        case 'PRODUCT_ARCHIVED':
          return t('errors.productArchived');
        case 'MEDIA_NOT_ATTACHABLE':
          return t('errors.mediaGone');
        case 'NOT_FOUND':
          return t('errors.notFound');
        case 'VALIDATION_ERROR':
          return t('errors.checkFields');
        case 'RATE_LIMITED':
          return err.retryAfterSeconds ? t('errors.rateLimited', { seconds: err.retryAfterSeconds }) : t('errors.generic');
        default:
          return t('errors.generic');
      }
    },
    [t],
  );
}
