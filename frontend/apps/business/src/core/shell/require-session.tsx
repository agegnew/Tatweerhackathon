'use client';

// Gate for every signed-in screen: while the session is checked only the boot screen shows (no protected content
// flashes, FE-005); signed out → /sign-in?next=<this page> (plus expired=1 when the session ended while open).
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { ErrorState } from '@liwa/ui';
import { useCoreT } from '../labels';
import { useSession } from '../session';
import { BootScreen } from './boot-screen';
import { Frame } from './frame';

export function RequireSession({ children }: { children: ReactNode }) {
  const t = useCoreT();
  const router = useRouter();
  const pathname = usePathname();
  const { status, signedOutReason, error, refresh } = useSession();

  useEffect(() => {
    if (status !== 'signed-out' || signedOutReason === 'user') return;
    const next = `${pathname}${window.location.search}`;
    const query = new URLSearchParams();
    if (next !== '/') query.set('next', next);
    if (signedOutReason === 'expired') query.set('expired', '1');
    const qs = query.toString();
    router.replace(qs ? `/sign-in?${qs}` : '/sign-in');
  }, [status, signedOutReason, pathname, router]);

  if (status === 'signed-in') return <>{children}</>;
  if (status === 'error') {
    return (
      <Frame>
        <ErrorState error={error} onRetry={() => void refresh()} />
      </Frame>
    );
  }
  return <BootScreen label={t('boot.checking')} />;
}
