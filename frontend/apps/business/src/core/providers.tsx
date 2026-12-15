'use client';

// Client providers of the business app, in this order: language (server-read cookie) > design system (Next <Link>)
// > session. The toaster sits at the end so every screen can toast.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LocaleRoot, type Locale } from '@liwa/i18n';
import { Toaster, UiProvider } from '@liwa/ui';
import { OfflineBanner } from './shell/offline-banner';
import { SessionProvider } from './session';

export function AppProviders({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <LocaleRoot locale={locale}>
      <UiProvider linkComponent={Link}>
        <SessionProvider>
          <OfflineBanner />
          {children}
        </SessionProvider>
        <Toaster />
      </UiProvider>
    </LocaleRoot>
  );
}
