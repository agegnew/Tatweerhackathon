'use client';

// Access states for the programs area: a section opened without the permission it needs (no API call is made), or a
// 403 PERMISSION_DENIED answer (the grant changed while the page was open). Both reuse the shell's calm card.
import { useT } from '@liwa/i18n';
import { coreCopy } from '@/core/copy';
import { useRegion, useRegionName } from '@/core/region';
import type { RegionPermission, SectionLabelKey } from '@/core/sections';
import { NoSectionAccess } from '@/core/shell/no-access';
import { isStatus } from '@/core/api';

export function isForbidden(err: unknown): boolean {
  return isStatus(err, 403, 'PERMISSION_DENIED');
}

/** "You don't have access to {section} in {region}" with the permissions it needs and a way back. */
export function NoAccess({ section, needs }: { section: SectionLabelKey; needs: readonly RegionPermission[] }) {
  const core = useT(coreCopy);
  const { regionId, role } = useRegion();
  const regionName = useRegionName();
  return <NoSectionAccess section={core(section)} region={regionName} role={role} needs={needs} overviewHref={`/${regionId}`} />;
}
