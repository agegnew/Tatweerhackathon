import { IBM_Plex_Mono, Readex_Pro, Reem_Kufi } from 'next/font/google';

/** Kufi display for the Arabic mark and headings. */
export const kufi = Reem_Kufi({ subsets: ['arabic', 'latin'], weight: ['500', '700'], variable: '--font-kufi', display: 'swap' });

/** Body text; also covers Arabic. */
export const readex = Readex_Pro({ subsets: ['arabic', 'latin'], variable: '--font-readex', display: 'swap' });

/** Only for the passport's machine-readable zone. */
export const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['500'], variable: '--font-mrz', display: 'swap' });
