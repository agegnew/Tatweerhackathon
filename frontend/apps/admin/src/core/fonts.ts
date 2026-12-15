import { Instrument_Sans, Noto_Sans_Arabic } from 'next/font/google';

/** Interface type (the customer app's "Clean premium" direction). */
export const instrument = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

/** The whole interface in Arabic, and Arabic names beside English (700 for amounts and the brand: no faux bold). */
export const notoArabic = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-arabic',
  display: 'swap',
});
