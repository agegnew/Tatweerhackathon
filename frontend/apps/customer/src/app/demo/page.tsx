import type { Metadata } from 'next';
import s from './demo.module.css';

export const metadata: Metadata = { title: 'Liwa demo', robots: { index: false, follow: false } };

// The one link judges open (README, slide QR). Each card lands in the right app, already signed in.
// Plain <a>: business and admin are separate Next apps on the same origin.
const ROLES = [
  { href: '/sign-in?demo=visitor&next=/', name: 'Mariam', role: 'Visitor', ar: 'زائرة', tone: 'green' },
  { href: '/sign-in?demo=visitor2&next=/', name: 'Omar', role: 'New visitor', ar: 'زائر جديد', tone: 'green' },
  { href: '/business/sign-in?demo=owner1', name: 'Hamdan', role: 'Shop owner', ar: 'صاحب متجر', tone: 'amber' },
  { href: '/business/sign-in?demo=cashier', name: 'Saeed', role: 'Cashier', ar: 'كاشير', tone: 'amber' },
  { href: '/admin/sign-in?demo=operator', name: 'Fatima', role: 'Region admin', ar: 'مشرفة المنطقة', tone: 'info' },
] as const;

export default function DemoHub() {
  return (
    <main className={s.page}>
      <header className={s.head}>
        <span className={s.mark} lang="ar" aria-hidden="true">
          ليوا
        </span>
        <h1 className={s.title}>Try Liwa</h1>
        <span className={s.chip}>Demo data</span>
      </header>
      <nav className={s.grid} aria-label="Pick a role">
        {ROLES.map((r) => (
          <a key={r.href} className={`${s.card} ${s[r.tone]}`} href={r.href}>
            <span className={s.avatar} aria-hidden="true">
              {r.name.slice(0, 1)}
            </span>
            <span className={s.text}>
              <span className={s.name}>{r.name}</span>
              <span className={s.role}>
                {r.role} · <span lang="ar">{r.ar}</span>
              </span>
            </span>
            <span className={s.go} aria-hidden="true">
              →
            </span>
          </a>
        ))}
      </nav>
    </main>
  );
}
