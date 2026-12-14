import { Instrument_Sans, Noto_Sans_Arabic } from 'next/font/google';

/** Interface and display type (approved Clean premium direction). */
export const instrument = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

/** Arabic names and titles, set beside the English. */
export const notoArabic = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600'],
  variable: '--font-arabic',
  display: 'swap',
});
