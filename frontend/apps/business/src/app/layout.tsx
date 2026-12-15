import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import { LocaleScript } from '@liwa/i18n/script';
import { instrument, notoArabic } from '@/core/fonts';
import { ServerLocaleRoot } from '@/core/locale-root';
import { BootScreen } from '@/core/shell/boot-screen';
import '@liwa/ui/tokens.css';
import '@liwa/ui/base.css';
import './globals.css';

// The manifest (app/manifest.ts) and the home-screen icons (app/icon.svg, app/apple-icon.png) are linked by Next.
export const metadata: Metadata = {
  title: { default: 'Liwa Business', template: '%s · Liwa Business' },
  description: 'Sell, manage orders and grow your family business on Liwa.',
  applicationName: 'Liwa Business',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Liwa Biz', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#f2f2ef',
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

// Static shell: <html lang dir> is set from the shared `liwa_locale` cookie by LocaleScript before the first paint;
// ServerLocaleRoot reads the same cookie on the server (inside <Suspense>, Next 16 cacheComponents), so the first HTML
// is already in the chosen language. Nothing here calls the API: /business/sign-in answers 200 without a session.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning className={`${instrument.variable} ${notoArabic.variable}`}>
      <head>
        <LocaleScript />
      </head>
      <body className="min-h-dvh antialiased">
        <Suspense fallback={<BootScreen />}>
          <ServerLocaleRoot>{children}</ServerLocaleRoot>
        </Suspense>
      </body>
    </html>
  );
}
