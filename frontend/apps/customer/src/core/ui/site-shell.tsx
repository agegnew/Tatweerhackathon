'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { cartCount, useCart } from '../cart';
import { kufi, readex } from '../fonts';
import { firstName, SessionProvider, useSession } from '../session';
import s from './site.module.css';

export const REPOSITORY_URL = 'https://github.com/agegnew/Tatweerhackathon';

const NAV = [
  { href: '/explore', label: 'Explore' },
  { href: '/passport', label: 'Passport' },
  { href: '/orders', label: 'Orders', hideSmall: true },
];

function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { me, checking, signOut } = useSession();
  const count = cartCount(useCart());

  return (
    <header className={s.header}>
      <div className={`${s.wrap} ${s.headerInner}`}>
        <Link href="/" className={s.brand} aria-label="Liwa home">
          <span lang="ar" dir="rtl">
            ليوا
          </span>
          <span className={s.brandEn}>Liwa</span>
        </Link>
        <nav className={s.nav} aria-label="Main">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`${s.navLink} ${n.hideSmall ? s.hideSmall : ''}`}
              aria-current={pathname === n.href || pathname.startsWith(`${n.href}/`) ? 'page' : undefined}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className={s.headerRight}>
          {count > 0 && (
            <Link href="/checkout" className={s.cartLink}>
              <span className={s.hideSmall}>Your order</span>
              <span className={s.cartCount} aria-label={`${count} items in your order`}>
                {count}
              </span>
            </Link>
          )}
          {checking ? null : me ? (
            <>
              <span className={`${s.muted} ${s.hideSmall}`}>{firstName(me)}</span>
              <button
                type="button"
                className={`${s.btn} ${s.btnGhost} ${s.btnSmall}`}
                onClick={async () => {
                  await signOut();
                  router.push('/');
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className={`${s.btn} ${s.btnSmall}`}>
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

/** Shown while the URL-aware header resolves (dynamic routes): the same bar, without the links that depend on the URL. */
function HeaderFallback() {
  return (
    <header className={s.header}>
      <div className={`${s.wrap} ${s.headerInner}`}>
        <Link href="/" className={s.brand} aria-label="Liwa home">
          <span lang="ar" dir="rtl">
            ليوا
          </span>
          <span className={s.brandEn}>Liwa</span>
        </Link>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className={s.footer}>
      <div className={`${s.wrap} ${s.footerInner}`}>
        <span>Liwa connects visitors with the family businesses of Al Dhafra. Tatweer Hackathon, Track 2: Community.</span>
        <span className={s.footerLinks}>
          <Link href="/progress">Build progress</Link>
          <a href={REPOSITORY_URL}>Source on GitHub</a>
          <a href="/health/ready">API status</a>
        </span>
      </div>
    </footer>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <div className={`${s.root} ${kufi.variable} ${readex.variable}`}>
        <Suspense fallback={<HeaderFallback />}>
          <Header />
        </Suspense>
        <main className={s.main}>{children}</main>
        <Footer />
      </div>
    </SessionProvider>
  );
}
