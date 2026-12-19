// "1st place" / "المركز الأول" for an award.
import { useCallback } from 'react';
import { useT } from '@liwa/i18n';
import { seasonsCopy } from './copy';

export function usePlaceWord(): (place: number) => string {
  const t = useT(seasonsCopy);
  return useCallback((place: number) => (place === 1 ? t('place.first') : place === 2 ? t('place.second') : place === 3 ? t('place.third') : t('place.n', { n: place })), [t]);
}
