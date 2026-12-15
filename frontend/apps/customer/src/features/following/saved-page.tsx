'use client';

// /saved — "Shops you follow" (FE-030, cust-social §2.5). A tap on a shop opens its page. "Following" unfollows in
// place with no confirm (following again is the undo), and the row stays until the next visit. Each row says which
// news the visitor gets from that shop and opens the same switches inline. Following never signs anyone up for news.
import Link from 'next/link';
import { useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { useSession } from '@/core/session';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconHeart, IconStar } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { EmptyState, NewsSwitches, SignInPrompt, useNewsSummary, usePaged } from '@/features/notifications';
import { BackLink, ErrorNote, Skeletons, displayName } from '@/features/pay';
import { savedCopy } from './copy';
import { FollowButton } from './follow-button';
import s from './following.module.css';
import type { FollowedShop } from './follows-store';

export function SavedPage() {
  const t = useT(savedCopy);
  const { me, checking } = useSession();
  return (
    <div className={`${u.narrow} ${s.page}`}>
      <BackLink href="/account" label={t('back')} />
      {checking ? (
        <Skeletons heights={[40, 112, 112, 112]} label={t('loading')} />
      ) : me ? (
        <Saved key={me.id} />
      ) : (
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next="/saved" />
      )}
    </div>
  );
}

function Saved() {
  const t = useT(savedCopy);
  const list = usePaged<FollowedShop>('/me/follows', 50);

  return (
    <>
      <header className={u.stack} style={{ gap: '0.35rem' }}>
        <h1 className={u.title}>{t('title')}</h1>
        <p className={`${u.small} ${u.muted}`}>{t('intro')}</p>
      </header>

      {list.status === 'loading' ? (
        <Skeletons heights={[112, 112, 112]} label={t('loading')} />
      ) : list.status === 'error' ? (
        <ErrorNote error={list.error} message={t('error')} onRetry={list.reload} />
      ) : list.items.length === 0 ? (
        <EmptyState
          Icon={IconHeart}
          action={
            <Link href="/" className={`${u.btn} ${u.btnBlock}`}>
              {t('explore')}
            </Link>
          }
        >
          {t('empty')}
        </EmptyState>
      ) : (
        <>
          <ul className={s.list}>
            {list.items.map((shop) => (
              <li key={shop.id}>
                <ShopRow shop={shop} />
              </li>
            ))}
          </ul>
          {list.more === 'error' && <ErrorNote message={t('error')} onRetry={list.loadMore} />}
          {list.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} onClick={list.loadMore} disabled={list.more === 'loading'}>
              {list.more === 'loading' ? t('loadingMore') : t('more')}
            </button>
          )}
        </>
      )}
    </>
  );
}

function ShopRow({ shop }: { shop: FollowedShop }) {
  const t = useT(savedCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const name = displayName(shop.name, locale) || t('unknown');
  const arabic = locale === 'ar' ? '' : businessArabic(shop);
  const sender = { kind: 'BUSINESS' as const, businessId: shop.id, name };
  const summary = useNewsSummary(sender);
  const count = shop.ratingCount ?? 0;
  const average = typeof shop.ratingAverage === 'number' ? f.number(shop.ratingAverage, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : null;
  const panelId = `news-${shop.id}`;

  return (
    <article className={`${u.card} ${s.row}`}>
      <div className={s.rowTop}>
        <Link href={`/businesses/${shop.id}`} className={s.rowLink}>
          {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until the merchant uploads their own */}
          <img className={s.rowPhoto} src={photoUrl(businessPhoto(shop), 'sm')} alt="" />
          <span className={s.rowText}>
            <span className={s.rowName} dir="auto">
              {name}
            </span>
            {arabic && (
              <span className={`${u.arabic} ${s.rowArabic}`} lang="ar">
                {arabic}
              </span>
            )}
            <span className={`${u.caption} ${u.muted} ${s.rowMeta}`}>
              {count > 0 && average ? (
                <>
                  <IconStar size={14} fill="currentColor" />
                  {t('rating', { avg: average, count })}
                </>
              ) : (
                t('noReviews')
              )}
            </span>
          </span>
          <IconChevronRight size={18} className={`${ICON_FLIP_RTL} ${s.rowChevron}`} />
        </Link>
        <FollowButton businessId={shop.id} businessName={name} variant="compact" shop={shop} newsSource="customer-web/saved" />
      </div>
      <div className={s.rowNews}>
        <span className={`${u.small} ${u.muted}`}>{summary}</span>
        <button
          type="button"
          className={`${u.textButton} ${s.change}`}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? undefined : t('changeLabel', { name })}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? t('done') : t('change')}
        </button>
      </div>
      {open && (
        <div id={panelId} className={s.rowPanel}>
          <NewsSwitches sender={sender} source="customer-web/saved" />
        </div>
      )}
    </article>
  );
}
