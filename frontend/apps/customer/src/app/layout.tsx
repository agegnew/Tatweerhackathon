import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { LocaleRoot } from '@liwa/i18n';
import { LocaleScript } from '@liwa/i18n/script';
import { PwaRegister } from '@/core/pwa';
import './globals.css';

export const metadata: Metadata = {
  title: 'Liwa',
  appleWebApp: { capable: true, title: 'Liwa', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: '#f2f2ef',
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
};

// The page is prerendered in English. LocaleScript sets <html lang dir> from the saved choice (the `liwa_locale` cookie
// shared by the three apps) before the first paint, so Arabic never flashes left-to-right; LocaleRoot then keeps it in
// sync and re-renders every useT() after a switch.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <LocaleScript />
        {/* The map's satellite tiles: open the connection while the page loads, not when the map asks. */}
        <link rel="preconnect" href="https://server.arcgisonline.com" crossOrigin="anonymous" />
      </head>
      <body className="min-h-dvh antialiased">
        <LocaleRoot>{children}</LocaleRoot>
        <PwaRegister />
      </body>
    </html>
  );
}
