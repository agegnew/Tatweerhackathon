// Server component: reads the shared language cookie so the first HTML is already in the right language and
// direction. It reads cookies(), so the root layout renders it inside <Suspense> (Next 16 cacheComponents).
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { LOCALE_COOKIE, parseCookieLocale } from '@liwa/i18n';
import { AppProviders } from './providers';

export async function ServerLocaleRoot({ children }: { children: ReactNode }) {
  const locale = parseCookieLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return <AppProviders locale={locale}>{children}</AppProviders>;
}
