'use client';

// Everything after sign-in: checks the session, sends a signed-out person to /sign-in?next=<here> (with ?expired=1
// when the session ended while the app was open), and shows "This account isn't a Liwa admin" when there is no
// region grant. Nothing below renders, so no admin API is called, until the grants are known (Appendix D.1).
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { ErrorState } from '@liwa/ui';
import { useSession } from '../session';
import { AccessGate } from './boot';
import { BarePage, LanguageButton, NoAdminAccess } from './no-access';

export function ConsoleGate({ children }: { children: ReactNode }) {
  const { status, access, error, expired, refresh } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status !== 'signed-out') return;
    const here = typeof window === 'undefined' ? pathname : `${pathname}${window.location.search}`;
    const params = new URLSearchParams();
    if (here && here !== '/') params.set('next', here);
    if (expired) params.set('expired', '1');
    const qs = params.toString();
    router.replace(qs ? `/sign-in?${qs}` : '/sign-in');
  }, [status, expired, pathname, router]);

  if (status === 'checking' || status === 'signed-out') return <AccessGate onRetry={() => void refresh()} />;
  if (status === 'error')
    return (
      <BarePage top={<LanguageButton />}>
        <ErrorState error={error} onRetry={() => void refresh()} />
      </BarePage>
    );
  if (!access || access.regionMemberships.length === 0) return <NoAdminAccess />;
  return <>{children}</>;
}
