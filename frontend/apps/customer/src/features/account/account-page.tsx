'use client';

// /account: profile and sign-out, then grouped rows (design §7.3): Your Liwa, Messages, Payments, For businesses,
// Language, Your data, About this demo.
// Rows link only to routes that exist, and a group with no rows is not shown. Cross-app rows (business, admin) are plain
// <a> because they are other Next apps.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ComponentType } from 'react';
import { useT } from '@liwa/i18n';
import { clearOfflineCaches } from '@/core/pwa';
import { firstName, useSession } from '@/core/session';
import { useApi } from '@/core/use-api';
import {
  ICON_FLIP_RTL,
  IconCheckCircle,
  IconChevronRight,
  IconExternal,
  IconLogOut,
  IconPassport,
  IconReceipt,
  IconRoute,
  IconShield,
  IconStore,
} from '@/core/ui/icons';
import { REPOSITORY_URL } from '@/core/ui/site-shell';
import u from '@/core/ui/ui.module.css';
import { DEMO_VISITORS } from '@/features/auth';
import s from './account.module.css';
import { accountCopy, dataCopy } from './copy';
import { LanguageSwitch } from './language-switch';
import { forgetLastIdentifier } from './step-up-sheet';
import { YourData } from './your-data';

type LinkKey = 'passport' | 'rewards' | 'challenges' | 'orders' | 'plan' | 'notifications' | 'saved' | 'messages' | 'wallet';
type GroupKey = 'yourLiwa' | 'messages' | 'payments';

interface LinkRow {
  href: string;
  key: LinkKey;
  Icon: ComponentType<{ size?: number }>;
}

// COMPOSE (integrator): uncomment each row, in place, once its route exists in the build (no dead links), and import its
// icon from '@/core/ui/icons'. Copy keys are ready in copy.ts. Keep the three groups separate (design §7.3).
const YOUR_LIWA: readonly LinkRow[] = [
  { href: '/passport', key: 'passport', Icon: IconPassport },
  // { href: '/rewards', key: 'rewards', Icon: IconGift },                          cust-loyalty
  // { href: '/challenges', key: 'challenges', Icon: IconTrophy },                  cust-loyalty
  { href: '/orders', key: 'orders', Icon: IconReceipt },
  { href: '/plan', key: 'plan', Icon: IconRoute },
];

const MESSAGES: readonly LinkRow[] = [
  // { href: '/notifications', key: 'notifications', Icon: IconBell },              cust-social
  // { href: '/saved', key: 'saved', Icon: IconHeart },                             cust-social
  // { href: '/notifications/settings', key: 'messages', Icon: IconMegaphone },     cust-social
];

const PAYMENTS: readonly LinkRow[] = [
  // { href: '/wallet', key: 'wallet', Icon: IconWallet },                          cust-pay
];

const GROUPS: ReadonlyArray<{ key: GroupKey; id: string; links: readonly LinkRow[] }> = [
  { key: 'yourLiwa', id: 'your-liwa-title', links: YOUR_LIWA },
  { key: 'messages', id: 'messages-title', links: MESSAGES },
  { key: 'payments', id: 'payments-title', links: PAYMENTS },
];

interface Memberships {
  businessMemberships: unknown[];
  regionMemberships: unknown[];
}

export function AccountPage() {
  const t = useT(accountCopy);
  const td = useT(dataCopy);
  const router = useRouter();
  const { me, checking, signOut, refresh } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [deletedReference, setDeletedReference] = useState<string | null>(null);

  return (
    <div className={u.narrow}>
      <h1 className={u.display}>{t('title')}</h1>

      {deletedReference && (
        <section className={s.deleted} role="status" aria-labelledby="deleted-title">
          <IconCheckCircle size={22} />
          <div className={s.deletedText}>
            <h2 id="deleted-title" className={u.h3}>
              {td('deletedTitle')}
            </h2>
            <p className={u.small}>{td('deletedBody')}</p>
            <p className={`${u.small} ${s.reference}`}>
              {td('reference')}: <bdi dir="ltr">{deletedReference.slice(0, 8)}</bdi>
            </p>
          </div>
        </section>
      )}

      {checking ? (
        <div className={u.skeleton} style={{ height: 120 }} aria-busy="true" aria-label={t('ui.loading')} />
      ) : me ? (
        <section className={`${u.card} ${s.profile}`}>
          <span className={s.avatar} aria-hidden="true">
            {firstName(me).charAt(0).toUpperCase()}
          </span>
          <span className={u.stack} style={{ gap: 0 }}>
            <strong className={u.h3}>{me.displayName ?? firstName(me)}</strong>
            <span className={`${u.small} ${u.muted}`}>{t('visitorAccount')}</span>
          </span>
          <button
            type="button"
            className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            onClick={async () => {
              setSigningOut(true);
              try {
                await signOut();
              } finally {
                clearOfflineCaches();
                forgetLastIdentifier();
                setSigningOut(false);
              }
              router.push('/');
            }}
          >
            <IconLogOut size={18} className={ICON_FLIP_RTL} />
            {signingOut ? t('signingOut') : t('ui.signOut')}
          </button>
        </section>
      ) : (
        !deletedReference && (
          <section className={`${u.card} ${u.cardPad}`}>
            <h2 className={u.h2}>{t('signInTitle')}</h2>
            <p className={u.muted}>{t('signInBody')}</p>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/account">
              {t('ui.signIn')}
            </Link>
          </section>
        )
      )}

      {GROUPS.map(({ key, id, links }) =>
        links.length === 0 ? null : (
          <section key={key} className={s.group} aria-labelledby={id}>
            <h2 id={id} className={s.groupTitle}>
              {t(`groups.${key}`)}
            </h2>
            <nav className={s.menu} aria-labelledby={id}>
              {links.map(({ href, key: linkKey, Icon }) => (
                <Link key={href} href={href} className={s.menuItem}>
                  <Icon size={22} />
                  <span>{t(`links.${linkKey}`)}</span>
                  <IconChevronRight size={18} className={ICON_FLIP_RTL} />
                </Link>
              ))}
            </nav>
          </section>
        ),
      )}

      {!checking && <ForBusinesses signedIn={me !== null} />}

      <section className={s.group} aria-labelledby="language-title">
        <h2 id="language-title" className={s.groupTitle}>
          {t('groups.language')}
        </h2>
        <div className={`${u.card} ${s.languageCard}`}>
          <LanguageSwitch labelledBy="language-title" />
          <p className={u.hint}>{me ? t('language.hintSignedIn') : t('language.hint')}</p>
        </div>
      </section>

      {me && (
        <YourData
          onDeleted={(reference) => {
            setDeletedReference(reference);
            void refresh();
            window.scrollTo({ top: 0 });
          }}
        />
      )}

      <section className={s.demo} aria-labelledby="about-title">
        <h2 id="about-title" className={u.h3}>
          {t('about.title')}
        </h2>
        <p className={`${u.small} ${u.muted}`}>{t('about.body')}</p>
        {!me && (
          <p className={`${u.small} ${u.muted}`}>
            {t('about.visitors', { emails: DEMO_VISITORS.map((d) => `⁨${d.email}⁩`).join(' · ') })}
          </p>
        )}
        <div className={s.links}>
          <Link className={u.link} href="/progress">
            {t('about.progress')}
          </Link>
          <a className={u.link} href={REPOSITORY_URL} target="_blank" rel="noreferrer">
            {t('about.source')} <IconExternal size={13} />
            <span className={u.srOnly}>{t('about.opensInNewTab')}</span>
          </a>
          <a className={u.link} href="/health/ready">
            {t('about.apiStatus')}
          </a>
        </div>
      </section>
    </div>
  );
}

/** Hand-off to the business and admin apps (biz-core F7 / §6). Errors are ignored: the generic row still works. */
function ForBusinesses({ signedIn }: { signedIn: boolean }) {
  const t = useT(accountCopy);
  const { data, error, loading } = useApi<{ data: Memberships }>(signedIn ? '/me/memberships' : null);
  const access = data?.data;

  let rows: Array<{ href: string; label: string; hint: string; Icon: ComponentType<{ size?: number }> }>;
  if (!signedIn) rows = [{ href: '/business/sign-in', label: t('business.sell'), hint: t('business.sellHint'), Icon: IconStore }];
  else if (error || !access) rows = [{ href: '/business', label: t('business.sell'), hint: t('business.sellHint'), Icon: IconStore }];
  else {
    rows = [
      access.businessMemberships.length > 0
        ? { href: '/business', label: t('business.workspace'), hint: t('business.workspaceHint'), Icon: IconStore }
        : { href: '/business/start', label: t('business.sell'), hint: t('business.sellHint'), Icon: IconStore },
    ];
    if (access.regionMemberships.length > 0) rows.push({ href: '/admin', label: t('business.admin'), hint: t('business.adminHint'), Icon: IconShield });
  }

  return (
    <section className={s.group} aria-labelledby="business-title">
      <h2 id="business-title" className={s.groupTitle}>
        {t('groups.business')}
      </h2>
      {signedIn && loading && !data ? (
        <div className={u.skeleton} style={{ height: 68 }} aria-busy="true" aria-label={t('ui.loading')} />
      ) : (
        <nav className={s.menu} aria-labelledby="business-title">
          {rows.map(({ href, label, hint, Icon }) => (
            // Another Next app: a plain link, never next/link.
            <a key={href} href={href} className={s.menuItem}>
              <Icon size={22} />
              <span className={s.menuText}>
                <span>{label}</span>
                <span className={`${u.small} ${u.muted}`}>{hint}</span>
              </span>
              <IconChevronRight size={18} className={ICON_FLIP_RTL} />
            </a>
          ))}
        </nav>
      )}
    </section>
  );
}
