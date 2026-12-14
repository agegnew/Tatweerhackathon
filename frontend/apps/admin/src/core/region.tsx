'use client';

// The region being administered: its grant (role + effective permissions), its record (name, time zone, passport
// programme) and permission checks. Mounted by app/(console)/[regionId]/layout.tsx with key={regionId}, so switching
// regions remounts everything below and nothing cached for region A survives into region B (admin-ops §2.5).
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Region } from '@liwa/api-client';
import { pickText, useLocale } from '@liwa/i18n';
import type { RegionGrant } from './session';
import type { Can, RegionPermission } from './sections';

export interface RegionValue {
  regionId: string;
  /** Undefined when the region is not active (absent from GET /v1/regions). */
  region: Region | undefined;
  grant: RegionGrant;
  role: string;
  permissions: ReadonlySet<string>;
  can: Can;
  canAny: (...permissions: RegionPermission[]) => boolean;
  /** The region's time zone (Asia/Dubai for every demo region). */
  zone: string;
}

const RegionContext = createContext<RegionValue | null>(null);

export function RegionProvider({ regionId, region, grant, children }: { regionId: string; region: Region | undefined; grant: RegionGrant; children: ReactNode }) {
  const value = useMemo<RegionValue>(() => {
    const permissions = new Set(grant.permissions);
    const can: Can = (p) => permissions.has(p);
    return {
      regionId,
      region,
      grant,
      role: grant.role,
      permissions,
      can,
      canAny: (...ps) => ps.some(can),
      zone: region?.timezone ?? 'Asia/Dubai',
    };
  }, [regionId, region, grant]);
  return <RegionContext.Provider value={value}>{children}</RegionContext.Provider>;
}

export function useRegion(): RegionValue {
  const r = useContext(RegionContext);
  if (!r) throw new Error('useRegion must be used inside <RegionProvider>');
  return r;
}

/** "Al Dhafra — demo" / "الظفرة — عرض تجريبي", or "Region …0001" for an inactive region. */
export function regionDisplayName(region: Region | undefined, regionId: string, locale: 'en' | 'ar'): string {
  const picked = pickText(region?.name, locale).text;
  if (picked) return picked;
  return locale === 'ar' ? `المنطقة …${regionId.slice(-4)}` : `Region …${regionId.slice(-4)}`;
}

/** The current region's name in the reader's language. */
export function useRegionName(): string {
  const { region, regionId } = useRegion();
  const { locale } = useLocale();
  return regionDisplayName(region, regionId, locale);
}
