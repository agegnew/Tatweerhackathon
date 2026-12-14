'use client';

// "All locations" / "Demo collection point" / "3 locations": where a member may work.
import { useCallback } from 'react';
import type { Branch, Membership } from '@liwa/api-client';
import { useCoreT } from '../labels';

export function useScopeLabel(): (membership: Pick<Membership, 'allBranches' | 'branchIds'>, branches?: readonly Branch[]) => string {
  const t = useCoreT();
  return useCallback(
    (m, branches) => {
      if (m.allBranches) return t('shell.allLocations');
      if (m.branchIds.length === 0) return t('shell.noLocations');
      const names = branches ? m.branchIds.map((id) => branches.find((b) => b.id === id)?.name).filter((n): n is string => !!n) : [];
      if (names.length === m.branchIds.length && names.length <= 2) return names.join(' · ');
      return t('shell.someLocations', { count: m.branchIds.length });
    },
    [t],
  );
}
