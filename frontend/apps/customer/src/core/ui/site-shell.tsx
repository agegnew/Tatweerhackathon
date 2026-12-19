'use client';

// The visitor app's chrome (Nati's design): a floating frosted top bar from 900px, a 5-tab bottom bar below it.
// Core must not import features, so features plug in through slots that app/(site)/layout.tsx fills:
//   topbarActions     desktop top bar, first in the right group (Ask Liwa)
//   topbarEndActions  desktop top bar, just before the avatar (notifications bell)
//   overlay           after the tab bar, inside the session (floating launchers, global panels)
// Right group order (design §7.3, plus the language switch from _rulings §2 item 1):
//   [Ask Liwa] [Your order, N] [Bell] [العربية | English] [Avatar | Sign in].
// Phones reach the language switch on the Account tab.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { adoptUserLocale, defineMessages, onLocaleChange, useLanguageSwitch, useT } from '@liwa/i18n';
import { api } from '../api';
import { cartCount, useCart } from '../cart';
import { instrument, notoArabic } from '../fonts';
import { OfflineBanner } from '../offline-banner';
import { firstName, SessionProvider, useSession } from '../session';
import { IconBag, IconExplore, IconGlobe, IconPassport, IconReceipt, IconRoute, IconUser } from './icons';
import s from './ui.module.css';

export const REPOSITORY_URL = 'https://github.com/agegnew/Tatweerhackathon';

const copy = defineMessages({
  en: {
    nav: {
      main: 'Main',
      explore: 'Explore',
      plan: 'Plan my day',
      planShort: 'Plan',
      passport: 'Passport',
      orders: 'Orders',
      account: 'Account',
      live: 'Live Liwa',
    },
    brandHome: 'Liwa, home',
    demoTitle: 'The businesses, products and payments in this demo are synthetic',
    yourOrder: 'Your order, {count}',
    yourOrderLabel: { one: 'Your order, {count} item', other: 'Your order, {count} items' },
    itemsInOrder: { one: '{count} item in your order', other: '{count} items in your order' },
    accountSignedIn: 'Account, signed in as {name}',
  },
  ar: {
    nav: {
      main: 'القائمة الرئيسية',
      explore: 'استكشف',
      plan: 'خطّط ليومك',
      planShort: 'خطّط',
      passport: 'الجواز',
      orders: 'الطلبات',
      account: 'الحساب',
      live: 'ليوا الآن',
    },
    brandHome: 'ليوا، الصفحة الرئيسية',
    demoTitle: 'الأنشطة التجارية والمنتجات والمدفوعات في هذا العرض تجريبية',
    yourOrder: 'طلبك، {count}',
    yourOrderLabel: {
      zero: 'طلبك فارغ',
      one: 'طلبك، منتج واحد',
      two: 'طلبك، منتجان',
      few: 'طلبك، {count} منتجات',
      many: 'طلبك، {count} منتجًا',
      other: 'طلبك، {count} منتج',
    },
    itemsInOrder: {
      zero: 'لا منتجات في طلبك',
      one: 'منتج واحد في طلبك',
      two: 'منتجان في طلبك',
      few: '{count} منتجات في طلبك',
      many: '{count} منتجًا في طلبك',
      other: '{count} منتج في طلبك',
    },
    accountSignedIn: 'الحساب، مسجّل الدخول باسم {name}',
  },
});

type NavKey = 'explore' | 'plan' | 'passport' | 'orders' | 'account';

interface NavItem {
  href: string;
  key: NavKey;
  Icon: ComponentType<{ size?: number }>;
  match: (path: string) => boolean;
}

const startsWithAny = (p: string, prefixes: readonly string[]) => prefixes.some((x) => p.startsWith(x));

/** Which tab is active for a path (design §7.3). Still five tabs; new routes light up the tab they belong to. */
export const NAV: readonly NavItem[] = [
  {
    href: '/',
    key: 'explore',
    Icon: IconExplore,
    match: (p) =>
      p === '/' ||
      startsWithAny(p, ['/explore', '/businesses', '/products', '/feed', '/events', '/live', '/return', '/harvest']) ||
      (p.startsWith('/box') && !p.startsWith('/box/orders')),
  },
  { href: '/plan', key: 'plan', Icon: IconRoute, match: (p) => p.startsWith('/plan') },
  { href: '/passport', key: 'passport', Icon: IconPassport, match: (p) => startsWithAny(p, ['/passport', '/challenges', '/rewards', '/visit']) },
  {
    href: '/orders',
    key: 'orders',
    Icon: IconReceipt,
    match: (p) => startsWithAny(p, ['/orders', '/checkout', '/box/orders', '/pay', '/claim', '/c/', '/receipts', '/bookings']),
  },
  {
    href: '/account',
    key: 'account',
    Icon: IconUser,
    match: (p) => startsWithAny(p, ['/account', '/sign-in', '/wallet', '/notifications', '/saved']),
  },
];

/** Full-screen map pages: the map runs under the chrome, so the main area has no padding. */
export function isImmersive(path: string): boolean {
  return path === '/' || path.startsWith('/explore') || path.startsWith('/plan');
}

function Brand() {
  const t = useT(copy);
  return (
    <Link href="/" className={s.brand} aria-label={t('brandHome')}>
      <span className={s.brandArabic} lang="ar" dir="rtl">
        ليوا
      </span>
      <span lang="en">Liwa</span>
    </Link>
  );
}

/**
 * Arabic in one tap from the desktop top bar. The button is named by the other language in itself ("العربية" /
 * "English", marked with its `lang`), so it reads and sounds right in either UI; the title explains it. From 900 to
 * 1199px only the globe shows and the name stays for screen readers. LocaleSync saves the choice to the account.
 */
function LanguageToggle() {
  const { other, label, ariaLabel, toggle } = useLanguageSwitch();
  return (
    <button type="button" className={`${s.btn} ${s.btnSecondary} ${s.btnSmall} ${s.langToggle}`} onClick={toggle} title={ariaLabel}>
      <IconGlobe size={18} />
      <span lang={other} className={s.langLabel}>
        {label}
      </span>
    </button>
  );
}

interface TopBarSlots {
  actions?: ReactNode;
  endActions?: ReactNode;
}

function TopBar({ actions, endActions }: TopBarSlots) {
  const t = useT(copy);
  const path = usePathname();
  const { me, checking } = useSession();
  const count = cartCount(useCart());
  return (
    <header className={s.topbar}>
      <div className={s.topbarLeft}>
        <Brand />
        <span className={s.demoBadge} title={t('demoTitle')}>
          {t('ui.demoData')}
        </span>
      </div>
      <nav className={s.nav} aria-label={t('nav.main')}>
        {NAV.slice(0, 4).map(({ href, key, match }) => (
          <Link key={href} href={href} className={s.navLink} aria-current={match(path) ? 'page' : undefined}>
            {key === 'plan' ? (
              <>
                <span className={s.navLong}>{t('nav.plan')}</span>
                <span className={s.navShort}>{t('nav.planShort')}</span>
              </>
            ) : (
              t(`nav.${key}`)
            )}
          </Link>
        ))}
        <Link href="/feed" className={s.navLink} aria-current={startsWithAny(path, ['/feed', '/events', '/live', '/return']) ? 'page' : undefined}>
          {t('nav.live')}
        </Link>
      </nav>
      <div className={s.topbarRight}>
        {actions}
        {count > 0 && (
          <Link href="/checkout" className={`${s.btn} ${s.btnSecondary} ${s.btnSmall}`} aria-label={t('yourOrderLabel', { count })}>
            <IconBag size={18} />
            <span className={s.topbarLabel} aria-hidden="true">
              {t('yourOrder', { count })}
            </span>
            <span className={s.topbarCount} aria-hidden="true">
              {count}
            </span>
          </Link>
        )}
        {endActions}
        <LanguageToggle />
        {checking ? null : me ? (
          <Link href="/account" className={s.avatar} aria-label={t('accountSignedIn', { name: firstName(me) })}>
            {firstName(me).charAt(0).toUpperCase()}
          </Link>
        ) : (
          <Link href={`/sign-in?next=${encodeURIComponent(path)}`} className={`${s.btn} ${s.btnSmall}`}>
            {t('ui.signIn')}
          </Link>
        )}
      </div>
    </header>
  );
}

function TabBar() {
  const t = useT(copy);
  const path = usePathname();
  const count = cartCount(useCart());
  return (
    <nav className={s.tabbar} aria-label={t('nav.main')}>
      {NAV.map(({ href, key, Icon, match }) => {
        const active = match(path);
        const showCart = href === '/orders' && count > 0;
        return (
          <Link key={href} href={showCart && !active ? '/checkout' : href} className={s.tab} aria-current={active ? 'page' : undefined}>
            <Icon size={24} />
            <span>{key === 'plan' ? t('nav.planShort') : t(`nav.${key}`)}</span>
            {showCart && (
              <span className={s.tabBadge} aria-label={t('itemsInOrder', { count })}>
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Keeps the signed-in account and this browser in the same language: adopts `me.locale` when this browser never chose,
 * and saves every switch to the account (`PATCH /v1/me { locale }`; a failure is harmless, the cookie already holds it).
 */
function LocaleSync() {
  const { me } = useSession();
  const signedIn = me !== null;
  const savedLocale = me?.locale;

  useEffect(() => {
    if (savedLocale) adoptUserLocale(savedLocale);
  }, [savedLocale]);

  useEffect(() => {
    if (!signedIn) return;
    return onLocaleChange((locale) => {
      api.patch('/me', { locale }).catch(() => undefined);
    });
  }, [signedIn]);

  return null;
}

interface Slots {
  topbarActions?: ReactNode;
  topbarEndActions?: ReactNode;
  overlay?: ReactNode;
}

function Chrome({ children, topbarActions, topbarEndActions, overlay }: Slots & { children: ReactNode }) {
  const path = usePathname();
  return (
    <>
      <LocaleSync />
      <TopBar actions={topbarActions} endActions={topbarEndActions} />
      <main className={isImmersive(path) ? s.mainImmersive : s.main}>{children}</main>
      <TabBar />
      {overlay}
    </>
  );
}

export interface SiteShellProps extends Slots {
  children: ReactNode;
}

export function SiteShell({ children, topbarActions, topbarEndActions, overlay }: SiteShellProps) {
  return (
    <SessionProvider>
      <div className={`${s.shell} ${instrument.variable} ${notoArabic.variable}`}>
        <OfflineBanner />
        <Suspense fallback={<main className={s.main}>{children}</main>}>
          <Chrome topbarActions={topbarActions} topbarEndActions={topbarEndActions} overlay={overlay}>
            {children}
          </Chrome>
        </Suspense>
      </div>
    </SessionProvider>
  );
}
