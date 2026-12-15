import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';
import { LOCALE_COOKIE, parseCookieLocale } from '@liwa/i18n';
import { LocaleScript } from '@liwa/i18n/script';
import { instrument, notoArabic } from '@/core/fonts';
import { Providers } from '@/core/providers';
import { BootScreen } from '@/core/shell/boot';
import './globals.css';
import '@liwa/ui/tokens.css';
import '@liwa/ui/base.css';

export const metadata: Metadata = {
  title: { default: 'Liwa Admin', template: '%s · Liwa Admin' },
  description: 'Region admin for Liwa: verify businesses, handle reports, publish events and challenges.',
  robots: { index: false, follow: false },
  // Installed on a phone it opens standalone (manifest.ts); the in-app back arrows are then the only back control.
  appleWebApp: { capable: true, title: 'Liwa Admin', statusBarStyle: 'default' },
  applicationName: 'Liwa Admin',
};

export const viewport: Viewport = {
  themeColor: '#f2f2ef',
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

// The saved language (the `liwa_locale` cookie shared by the three apps) picks the server-rendered language, so Arabic
// renders in Arabic. LocaleScript sets <html lang dir> before the first paint; LocaleRoot keeps them in sync afterwards.
async function LocaleFromCookie({ children }: { children: ReactNode }) {
  const locale = parseCookieLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return <Providers locale={locale}>{children}</Providers>;
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning className={`${instrument.variable} ${notoArabic.variable}`}>
      <head>
        <LocaleScript />
      </head>
      <body>
        <Suspense fallback={<BootScreen />}>
          <LocaleFromCookie>{children}</LocaleFromCookie>
        </Suspense>
      </body>
    </html>
  );
}
