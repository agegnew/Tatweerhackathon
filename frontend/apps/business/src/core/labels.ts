'use client';

// Plain-words labels shared by the shell and the feature screens: permissions (never shown as raw strings),
// sections, categories, branch kinds and visibility.
import { useCallback } from 'react';
import { useT } from '@liwa/i18n';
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

/** Category label; a free-text category (older data) is shown as is. */
export function useCategoryLabel(): (code: string | null | undefined) => string {
  const t = useCoreT();
  return useCallback((code) => (isKnownCategory(code) ? t(`category.${code}`) : (code ?? '')), [t]);
}
