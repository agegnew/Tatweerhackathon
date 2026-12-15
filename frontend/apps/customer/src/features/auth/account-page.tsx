'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { firstName, useSession } from '@/core/session';
import { IconChevronRight, IconExternal, IconPassport, IconReceipt, IconRoute, IconUser } from '@/core/ui/icons';
import { REPOSITORY_URL } from '@/core/ui/site-shell';
import u from '@/core/ui/ui.module.css';
import a from './auth.module.css';
import { DEMO_VISITORS } from './sign-in-page';

const LINKS = [
  { href: '/passport', label: 'Your passport', Icon: IconPassport },
  { href: '/orders', label: 'Orders and receipts', Icon: IconReceipt },
  { href: '/plan', label: 'Plan my day', Icon: IconRoute },
  { href: '/demo', label: 'Demo accounts', Icon: IconUser },
];

export function AccountPage() {
  const router = useRouter();
  const { me, checking, signOut } = useSession();

  return (
    <div className={u.narrow}>
      <h1 className={u.display}>Account</h1>

      {checking ? (
        <div className={u.skeleton} style={{ height: 120 }} />
      ) : me ? (
        <section className={`${u.card} ${a.profile}`}>
          <span className={a.avatar}>{firstName(me).charAt(0).toUpperCase()}</span>
          <span className={u.stack} style={{ gap: 0 }}>
            <strong className={u.h3}>{me.displayName ?? firstName(me)}</strong>
            <span className={`${u.small} ${u.muted}`}>Visitor account</span>
          </span>
          <button
            type="button"
            className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`}
            onClick={async () => {
              await signOut();
              router.push('/');
            }}
          >
            Sign out
          </button>
        </section>
      ) : (
        <section className={`${u.card} ${u.cardPad}`}>
          <h2 className={u.h2}>Sign in to keep your stamps</h2>
          <p className={u.muted}>Your passport, orders and saved routes follow your account. We send a one-time code, no password.</p>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/account">
            Sign in
          </Link>
        </section>
      )}

      <nav className={a.menu} aria-label="Your Liwa">
        {LINKS.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className={a.menuItem}>
            <Icon size={22} />
            <span>{label}</span>
            <IconChevronRight size={18} />
          </Link>
        ))}
      </nav>

      <section className={a.demo} aria-labelledby="about-title">
        <h2 id="about-title" className={u.h3}>
          About this demo
        </h2>
        <p className={`${u.small} ${u.muted}`}>
          Liwa connects visitors with the family businesses of Al Dhafra. Tatweer Hackathon, Track 2: Community. The businesses, products and photos here are demo data, and payments
          go through the AirPay simulator.
        </p>
        {!me && (
          <p className={`${u.small} ${u.muted}`}>
            Demo visitors: {DEMO_VISITORS.map((d) => d.email).join(' and ')}. The sign-in code is shown on screen.
          </p>
        )}
        <div className={a.links}>
          <Link className={u.link} href="/progress">
            Build progress
          </Link>
          <a className={u.link} href={REPOSITORY_URL} target="_blank" rel="noreferrer">
            Source on GitHub <IconExternal size={13} />
          </a>
          <a className={u.link} href="/health/ready">
            API status
          </a>
        </div>
      </section>
    </div>
  );
}
