import { Instrument_Sans, Noto_Sans_Arabic } from 'next/font/google';

// Same families as the visitor app (apps/customer/src/core/fonts.ts): one product, one type system.

/** Interface and display type (approved Clean premium direction). */
export const instrument = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

/** Arabic interface and merchant names. */
export const notoArabic = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600'],
  variable: '--font-arabic',
  display: 'swap',
});
