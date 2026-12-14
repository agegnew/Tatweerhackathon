'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, type ComponentType, type ReactNode } from 'react';
import { cartCount, useCart } from '../cart';
import { instrument, notoArabic } from '../fonts';
import { firstName, SessionProvider, useSession } from '../session';
import { IconBag, IconExplore, IconPassport, IconReceipt, IconRoute, IconUser } from './icons';
import s from './ui.module.css';

export const REPOSITORY_URL = 'https://github.com/agegnew/Tatweerhackathon';

interface NavItem {
  href: string;
  label: string;
  Icon: ComponentType<{ size?: number }>;
  match: (path: string) => boolean;
}

const NAV: NavItem[] = [
  { href: '/', label: 'Explore', Icon: IconExplore, match: (p) => p === '/' || p.startsWith('/explore') || p.startsWith('/businesses') },
  { href: '/plan', label: 'Plan my day', Icon: IconRoute, match: (p) => p.startsWith('/plan') },
  { href: '/passport', label: 'Passport', Icon: IconPassport, match: (p) => p.startsWith('/passport') },
  { href: '/orders', label: 'Orders', Icon: IconReceipt, match: (p) => p.startsWith('/orders') || p.startsWith('/checkout') },
  { href: '/account', label: 'Account', Icon: IconUser, match: (p) => p.startsWith('/account') || p.startsWith('/sign-in') },
];

/** Full-screen map pages: the map runs under the chrome, so the main area has no padding. */
export function isImmersive(path: string): boolean {
  return path === '/' || path.startsWith('/explore') || path.startsWith('/plan');
}

function Brand() {
  return (
    <Link href="/" className={s.brand} aria-label="Liwa, home">
      <span className={s.brandArabic} lang="ar" dir="rtl">
        ليوا
      </span>
      <span>Liwa</span>
    </Link>
  );
}

function TopBar() {
  const path = usePathname();
  const { me, checking } = useSession();
  const count = cartCount(useCart());
  return (
    <header className={s.topbar}>
      <div className={s.topbarLeft}>
        <Brand />
        <span className={s.demoBadge} title="The businesses, products and payments in this demo are synthetic">
          Demo data
        </span>
      </div>
      <nav className={s.nav} aria-label="Main">
        {NAV.slice(0, 4).map(({ href, label, match }) => (
          <Link key={href} href={href} className={s.navLink} aria-current={match(path) ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className={s.topbarRight}>
        {count > 0 && (
          <Link href="/checkout" className={`${s.btn} ${s.btnSecondary} ${s.btnSmall}`}>
            <IconBag size={18} />
            Your order, {count}
          </Link>
        )}
        {checking ? null : me ? (
          <Link href="/account" className={s.avatar} aria-label={`Account, signed in as ${firstName(me)}`}>
            {firstName(me).charAt(0).toUpperCase()}
          </Link>
        ) : (
          <Link href={`/sign-in?next=${encodeURIComponent(path)}`} className={`${s.btn} ${s.btnSmall}`}>
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}

function TabBar() {
  const path = usePathname();
  const count = cartCount(useCart());
  return (
    <nav className={s.tabbar} aria-label="Main">
      {NAV.map(({ href, label, Icon, match }) => {
        const active = match(path);
        const showCart = href === '/orders' && count > 0;
        return (
          <Link key={href} href={showCart && !active ? '/checkout' : href} className={s.tab} aria-current={active ? 'page' : undefined}>
            <Icon size={24} />
            <span>{label === 'Plan my day' ? 'Plan' : label}</span>
            {showCart && (
              <span className={s.tabBadge} aria-label={`${count} items in your order`}>
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function Chrome({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <>
      <TopBar />
      <main className={isImmersive(path) ? s.mainImmersive : s.main}>{children}</main>
      <TabBar />
    </>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <div className={`${s.shell} ${instrument.variable} ${notoArabic.variable}`}>
        <Suspense fallback={<main className={s.main}>{children}</main>}>
          <Chrome>{children}</Chrome>
        </Suspense>
      </div>
    </SessionProvider>
  );
}
