'use client';

// Every demo account on one screen, grouped by app: Visitor, Business, Admin. A tap signs in right here (the demo
// server replaces whatever session the browser had), then opens that account's app, so switching roles always works,
// whoever was signed in before. The admin group also opens the live wall (the festival's big screen) in one tap.
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { defineMessages, useLocale, useT } from '@liwa/i18n';
import { api, errorMessage, resetCsrf } from '@/core/api';
import { IconChevronRight, IconExplore, IconPlay, IconShield, IconStore } from '@/core/ui/icons';
import s from './demo-hub.module.css';

const copy = defineMessages({
  en: {
    title: 'Demo accounts',
    lead: 'Tap one to sign in',
    demoData: 'Demo data',
    language: 'العربية',
    group: {
      visitor: { title: 'Visitor', tag: 'Explore, order, collect stamps' },
      business: { title: 'Business', tag: 'Sell, orders, products' },
      admin: { title: 'Admin', tag: 'Verify, impact, live wall' },
    },
    role: {
      visitor: 'Visitor',
      newVisitor: 'New visitor',
      owner: 'Owner',
      cashier: 'Cashier',
      admin: 'Region admin',
      wall: 'Big screen',
    },
    opening: 'Signing in…',
    oneAtATime: 'One account at a time',
    back: 'Back to the map',
  },
  ar: {
    title: 'الحسابات التجريبية',
    lead: 'اضغط على حساب للدخول',
    demoData: 'بيانات تجريبية',
    language: 'English',
    group: {
      visitor: { title: 'الزائر', tag: 'استكشف واطلب واجمع الأختام' },
      business: { title: 'الأعمال', tag: 'البيع والطلبات والمنتجات' },
      admin: { title: 'الإدارة', tag: 'التحقق والأثر والشاشة المباشرة' },
    },
    role: {
      visitor: 'زائر',
      newVisitor: 'زائر جديد',
      owner: 'المالك',
      cashier: 'كاشير',
      admin: 'مشرف المنطقة',
      wall: 'الشاشة الكبيرة',
    },
    opening: 'جارٍ الدخول…',
    oneAtATime: 'حساب واحد في كل مرة',
    back: 'العودة إلى الخريطة',
  },
});

type Group = 'visitor' | 'business' | 'admin';
type Role = 'visitor' | 'newVisitor' | 'owner' | 'cashier' | 'admin' | 'wall';
type Text = { en: string; ar: string };
interface DemoAccount {
  account: string;
  name: Text;
  role: Role;
  place?: Text;
  /** Opens this page instead of the group's app (the live wall signs in as the region admin). */
  home?: string;
  icon?: ReactNode;
}

/** The seeded demo identities (`<account>@example.invalid`) and the app each one opens. */
const GROUPS: ReadonlyArray<{ id: Group; home: string; icon: ReactNode; accounts: readonly DemoAccount[] }> = [
  {
    id: 'visitor',
    home: '/',
    icon: <IconExplore size={22} />,
    accounts: [
      { account: 'visitor', name: { en: 'Mariam', ar: 'مريم' }, role: 'visitor' },
      { account: 'visitor2', name: { en: 'Omar', ar: 'عمر' }, role: 'newVisitor' },
    ],
  },
  {
    id: 'business',
    home: '/business',
    icon: <IconStore size={22} />,
    accounts: [
      { account: 'owner1', name: { en: 'Hamdan', ar: 'حمدان' }, role: 'owner', place: { en: 'Al Hamra Dates', ar: 'تمور الحمراء' } },
      { account: 'cashier', name: { en: 'Saeed', ar: 'سعيد' }, role: 'cashier', place: { en: 'Al Hamra Dates', ar: 'تمور الحمراء' } },
      { account: 'owner2', name: { en: 'Shamsa', ar: 'شمسة' }, role: 'owner', place: { en: 'Moreeb Weaves', ar: 'نسيج المريب' } },
      { account: 'owner3', name: { en: 'Khalifa', ar: 'خليفة' }, role: 'owner', place: { en: 'Liwa Gahwa', ar: 'قهوة ليوا' } },
      { account: 'owner4', name: { en: 'Mouza', ar: 'موزة' }, role: 'owner', place: { en: 'Mezaira Pottery', ar: 'فخار مزيرعة' } },
    ],
  },
  {
    id: 'admin',
    home: '/admin',
    icon: <IconShield size={22} />,
    accounts: [
      { account: 'operator', name: { en: 'Fatima', ar: 'فاطمة' }, role: 'admin', place: { en: 'Al Dhafra', ar: 'الظفرة' } },
      { account: 'operator', name: { en: 'Live wall', ar: 'الشاشة المباشرة' }, role: 'wall', place: { en: 'Al Dhafra', ar: 'الظفرة' }, home: '/wall', icon: <IconPlay size={20} /> },
    ],
  },
];

export function DemoHub() {
  const t = useT(copy);
  const { locale, setLocale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function signIn(row: string, account: string, home: string) {
    setBusy(row);
    setError('');
    try {
      await api.post('/dev/demo-sessions', { account });
      resetCsrf();
      // A full load: business and admin are separate apps on this origin, and each reads the new session fresh.
      window.location.assign(home);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  return (
    <main className={s.page}>
      <header className={s.head}>
        <div className={s.brand}>
          <span className={s.mark} lang="ar" aria-hidden="true">
            ليوا
          </span>
          <span className={s.chip}>{t('demoData')}</span>
          <button type="button" className={s.lang} onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')} lang={locale === 'ar' ? 'en' : 'ar'}>
            {t('language')}
          </button>
        </div>
        <h1 className={s.title}>{t('title')}</h1>
        <p className={s.lead}>{t('lead')}</p>
      </header>

      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}

      <div className={s.groups}>
        {GROUPS.map((g) => (
          <section key={g.id} className={`${s.group} ${s[g.id]}`} aria-labelledby={`demo-${g.id}`}>
            <div className={s.groupHead}>
              <span className={s.groupIcon} aria-hidden="true">
                {g.icon}
              </span>
              <span className={s.groupText}>
                <h2 id={`demo-${g.id}`} className={s.groupTitle}>
                  {t(`group.${g.id}.title`)}
                </h2>
                <span className={s.groupTag}>{t(`group.${g.id}.tag`)}</span>
              </span>
            </div>
            <ul className={s.list}>
              {g.accounts.map((d) => {
                const row = `${d.account}:${d.home ?? g.home}`;
                return (
                <li key={row}>
                  <button
                    type="button"
                    className={s.account}
                    disabled={busy !== null}
                    aria-busy={busy === row}
                    onClick={() => void signIn(row, d.account, d.home ?? g.home)}
                  >
                    <span className={s.avatar} aria-hidden="true">
                      {d.icon ?? d.name[locale].slice(0, 1)}
                    </span>
                    <span className={s.accountText}>
                      <span className={s.name}>{d.name[locale]}</span>
                      <span className={s.sub}>
                        {busy === row ? t('opening') : d.place ? `${t(`role.${d.role}`)} · ${d.place[locale]}` : t(`role.${d.role}`)}
                      </span>
                    </span>
                    <IconChevronRight size={18} className={s.go} />
                  </button>
                </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <footer className={s.foot}>
        <span>{t('oneAtATime')}</span>
        <Link href="/" className={s.back}>
          {t('back')}
        </Link>
      </footer>
    </main>
  );
}
