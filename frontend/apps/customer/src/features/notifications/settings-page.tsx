'use client';

// /notifications/settings — message settings (FE-030/FE-031, cust-social §2.4).
// - Order and receipt messages are labelled "Always on": they are not marketing and have no switch.
// - Liwa community news (REGION_MARKETING) and news from each shop (MERCHANT_MARKETING) are separate switches, per
//   channel, all off until the visitor turns them on. Each switch saves at once.
// - Shops listed: the ones followed (in follow order), then any with a stored choice (even after an unfollow), so a
//   choice can always be withdrawn. `?business={id}` scrolls to and highlights that shop (and lists it if missing).
// - While the stored choices are unknown, no switch is drawn (NewsSwitches), so "off" is never shown by mistake.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { useSession } from '@/core/session';
import { businessPhoto, photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconReceipt, IconStore } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useLocations, type Location } from '@/features/discovery';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { useFollows, type FollowedShop } from '@/features/following/follows-store';
import { BackLink, ErrorNote, Skeletons, displayName } from '@/features/pay';
import { useConsents } from './consents-store';
import { settingsCopy } from './copy';
import { EmptyState, SignInPrompt } from './kit';
import n from './notifications.module.css';
import { NewsSwitches } from './news-switches';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function SettingsPage() {
  const t = useT(settingsCopy);
  const params = useSearchParams();
  const { me, checking } = useSession();
  const from = params.get('from');
  const raw = params.get('business');
  const focus = raw && UUID.test(raw) ? raw : null;
  const back =
    from === 'inbox'
      ? { href: '/notifications', label: t('back.inbox') }
      : from === 'store' && focus
        ? { href: `/businesses/${focus}`, label: t('back.store') }
        : { href: '/account', label: t('back.account') };
  const next = `/notifications/settings${focus ? `?business=${focus}` : ''}`;

  return (
    <div className={`${u.narrow} ${n.page}`}>
      <BackLink href={back.href} label={back.label} />
      {checking ? (
        <Skeletons heights={[40, 120, 160, 200]} label={t('loading')} />
      ) : me ? (
        <Settings key={me.id} focus={focus} />
      ) : (
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next={next} />
      )}
    </div>
  );
}

function Settings({ focus }: { focus: string | null }) {
  const t = useT(settingsCopy);
  const { locale } = useLocale();
  const consents = useConsents();
  const follows = useFollows();
  // One read of the region and its map (useLocations also returns the region).
  const { region, locations, error: placesError } = useLocations();
  const regionLoading = !region && !placesError;

  // The choices may have changed in another tab or on another device since this account's cache was filled.
  const { refreshIfOlder } = consents;
  useEffect(() => {
    refreshIfOlder(30_000);
  }, [refreshIfOlder]);

  const loading = consents.status === 'loading' || follows.status === 'loading';
  const ids: string[] = [];
  for (const id of [...(focus ? [focus] : []), ...follows.ids, ...consents.businessIds]) if (!ids.includes(id)) ids.push(id);

  const byId = new Map<string, Location>();
  for (const l of locations ?? []) if (!byId.has(l.business.id)) byId.set(l.business.id, l);
  const regionName = region ? displayName(region.name, locale) : '';

  return (
    <>
      <header className={u.stack} style={{ gap: '0.35rem' }}>
        <h1 className={u.title}>{t('title')}</h1>
        <p className={`${u.small} ${u.muted}`}>{t('intro')}</p>
      </header>

      <section className={`${u.card} ${n.alwaysOn}`} aria-labelledby="always-on-title">
        <span className={n.alwaysIcon} aria-hidden="true">
          <IconReceipt size={20} />
        </span>
        <div className={n.alwaysText}>
          <div className={n.alwaysHead}>
            <h2 id="always-on-title" className={u.h3}>
              {t('alwaysOn.title')}
            </h2>
            <span className={`${u.pill} ${u.pillGreen}`}>{t('alwaysOn.badge')}</span>
          </div>
          <p className={`${u.small} ${u.muted}`}>{t('alwaysOn.body')}</p>
        </div>
      </section>

      <section className={n.block} aria-labelledby="community-title">
        <h2 id="community-title" className={u.h2}>
          {regionName ? t('community.title', { region: regionName }) : t('community.titleNoRegion')}
        </h2>
        {region && <p className={`${u.small} ${u.muted}`}>{t('community.body', { region: regionName })}</p>}
        <div className={`${u.card} ${n.cardPad}`}>
          {region ? (
            <NewsSwitches sender={{ kind: 'REGION', regionId: region.id, name: regionName }} source="customer-web/settings" />
          ) : regionLoading ? (
            <div className={`${u.skeleton} ${n.switchSkeleton}`} aria-busy="true" />
          ) : (
            <ErrorNote error={placesError} message={t('community.unavailable')} />
          )}
        </div>
      </section>

      <section className={n.block} aria-labelledby="shops-title">
        <h2 id="shops-title" className={u.h2}>
          {t('shops.title')}
        </h2>
        <p className={`${u.small} ${u.muted}`}>{t('shops.intro')}</p>
        {loading ? (
          <Skeletons heights={[150, 150]} label={t('loading')} />
        ) : ids.length === 0 ? (
          <EmptyState
            Icon={IconStore}
            action={
              <Link href="/" className={`${u.btn} ${u.btnBlock}`}>
                {t('shops.explore')}
              </Link>
            }
          >
            {t('shops.empty')}
          </EmptyState>
        ) : (
          <ul className={n.shopList}>
            {ids.map((id) => (
              <li key={id}>
                <ShopCard id={id} location={byId.get(id)} followed={follows.shop(id)} following={follows.isFollowing(id)} highlight={id === focus} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

interface ShopCardProps {
  id: string;
  location: Location | undefined;
  followed: FollowedShop | undefined;
  following: boolean;
  highlight: boolean;
}

function ShopCard({ id, location, followed, following, highlight }: ShopCardProps) {
  const t = useT(settingsCopy);
  const { locale } = useLocale();
  const ref = useRef<HTMLElement>(null);
  const source = location?.business ?? followed;
  const name = source ? displayName(source.name, locale) : '';
  const known = Boolean(source);

  useEffect(() => {
    if (!highlight || !ref.current) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    ref.current.focus({ preventScroll: true });
  }, [highlight]);

  return (
    <article ref={ref} tabIndex={highlight ? -1 : undefined} className={`${u.card} ${n.shopCard} ${highlight ? n.highlight : ''}`} aria-label={name || t('shops.unknown')}>
      {known ? (
        <Link href={`/businesses/${id}`} className={n.shopHead} aria-label={t('shops.open', { name })}>
          {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until the merchant uploads their own */}
          <img className={n.shopPhoto} src={photoUrl(businessPhoto(source), 'sm')} alt="" />
          <span className={n.shopText}>
            <span className={n.shopName} dir="auto">
              {name}
            </span>
            <span className={`${u.caption} ${u.muted}`}>{following ? t('shops.following') : t('shops.notFollowing')}</span>
          </span>
          <IconChevronRight size={18} className={ICON_FLIP_RTL} />
        </Link>
      ) : (
        <div className={n.shopHead}>
          <span className={`${n.shopPhoto} ${n.shopPhotoBlank}`} aria-hidden="true">
            <IconStore size={20} />
          </span>
          <span className={n.shopText}>
            <span className={n.shopName}>{t('shops.unknown')}</span>
            <span className={`${u.caption} ${u.muted}`}>{following ? t('shops.following') : t('shops.notFollowing')}</span>
          </span>
        </div>
      )}
      <NewsSwitches sender={{ kind: 'BUSINESS', businessId: id, name: name || t('shops.unknown') }} source="customer-web/settings" />
    </article>
  );
}
