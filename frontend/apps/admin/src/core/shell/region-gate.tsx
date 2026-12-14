'use client';

// One region: checks the id and the grant before anything renders (an unassigned region answers 404 in the API, so
// no call is made for it), mounts the region context and the shell. Watches the grant while open: permissions that
// shrink show "Your access has changed."; a grant that disappears shows "Your admin access to {region} has ended."
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { toast } from '@liwa/ui';
import { coreCopy } from '../copy';
import { regionDisplayName, RegionProvider } from '../region';
import { UUID_RE } from '../sections';
import { regionById, useSession } from '../session';
import { AdminShell } from './admin-shell';
import { NoRegionAccess } from './no-access';

export function RegionGate({ regionId, children }: { regionId: string; children: ReactNode }) {
  const t = useT(coreCopy);
  const { locale } = useLocale();
  const { access, regions } = useSession();
  const grant = access?.regionMemberships.find((g) => g.regionId === regionId);
  const region = regionById(regions, regionId);
  const seen = useRef<{ had: boolean; permissions: string[] }>({ had: false, permissions: [] });
  // Remember (during render) that this page had a grant, so its disappearance reads as "ended", not "never had".
  const [hadGrant, setHadGrant] = useState(false);
  if (grant && !hadGrant) setHadGrant(true);
  const ended = !grant && hadGrant;

  useEffect(() => {
    if (!grant) return;
    const before = seen.current;
    const lost = before.had && before.permissions.some((p) => !grant.permissions.includes(p));
    seen.current = { had: true, permissions: grant.permissions };
    if (lost) toast.info(t('access.changed'));
  }, [grant, t]);

  useEffect(() => {
    if (!grant) return;
    try {
      localStorage.setItem('liwa.admin.lastRegion', regionId);
    } catch {
      // Storage blocked: the picker just won't mark it.
    }
  }, [grant, regionId]);

  if (!UUID_RE.test(regionId)) return <NoRegionAccess kind="not-found" />;
  if (!grant) return <NoRegionAccess kind={ended ? 'ended' : 'not-member'} regionName={regionDisplayName(region, regionId, locale)} />;
  return (
    <RegionProvider key={regionId} regionId={regionId} region={region} grant={grant}>
      <AdminShell>{children}</AdminShell>
    </RegionProvider>
  );
}
