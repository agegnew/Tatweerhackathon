'use client';

// Client providers for the whole admin app: language, the design system's router link, the session, toasts and the
// offline banner. Pages and features never configure these again.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LocaleRoot, type Locale } from '@liwa/i18n';
import { Toaster, UiProvider } from '@liwa/ui';
import { SessionProvider } from './session';
import { OfflineBanner } from './shell/offline-banner';

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <LocaleRoot locale={locale}>
      <UiProvider linkComponent={Link}>
        <SessionProvider>
          <OfflineBanner />
          {children}
          <Toaster />
        </SessionProvider>
      </UiProvider>
    </LocaleRoot>
  );
}
