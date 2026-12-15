'use client';

// Follow / Following (FE-030, cust-social §2.1). One tap toggles (PUT or DELETE /v1/me/follows/{id}), flipping at once
// and rolling back with a reason if the call fails. Following never turns on messages: after a follow, a toast says so
// and offers "Get their news", which opens the news sheet with every switch off. The sheet never opens by itself.
// Guests get a link to sign in that comes back to this page.
//   variant="hero"       frosted pill at the top inline-end of the store hero (positions itself)
//   variant="secondary"  full button (the thanks card after a review)
//   variant="compact"    small pill for lists (/saved, an event's organizer card)
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { IconHeart } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { NewsSheet } from '@/features/notifications';
import { followCopy } from './copy';
import s from './following.module.css';
import { useFollows, type FollowedShop } from './follows-store';
import { ActionToast, type ToastMessage } from './toast';

export interface FollowButtonProps {
  businessId: string;
  /** The shop's name as shown on the page (for labels, the toast and the news sheet). */
  businessName: string;
  variant?: 'hero' | 'secondary' | 'compact';
  className?: string;
  /** Kept with the follow so lists can show the shop before the next read. */
  shop?: FollowedShop;
  /** Recorded with a news choice made from the toast: e.g. 'customer-web/store'. */
  newsSource?: string;
}

let toastIds = 0;

export function FollowButton({ businessId, businessName, variant = 'compact', className, shop, newsSource = 'customer-web/store' }: FollowButtonProps) {
  const t = useT(followCopy);
  const path = usePathname();
  const follows = useFollows();
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [newsOpen, setNewsOpen] = useState(false);

  const look =
    variant === 'hero' ? s.hero : variant === 'secondary' ? `${u.btn} ${u.btnSecondary} ${s.secondary}` : s.compact;

  if (follows.status === 'signed-out') {
    return (
      <Link
        href={`/sign-in?next=${encodeURIComponent(path)}`}
        className={`${look} ${className ?? ''}`}
        aria-label={t('signInLabel', { name: businessName })}
      >
        <IconHeart size={18} />
        <span>{t('follow')}</span>
      </Link>
    );
  }

  const following = follows.isFollowing(businessId);
  const busy = follows.status === 'loading' || follows.isPending(businessId);

  async function toggle() {
    if (busy) return;
    try {
      if (following) {
        await follows.unfollow(businessId);
      } else {
        await follows.follow(businessId, shop);
        setToast({
          id: ++toastIds,
          text: t('toast', { name: businessName }),
          action: { label: t('getNews'), onClick: () => setNewsOpen(true) },
        });
      }
    } catch (err) {
      const text = err instanceof ApiError && err.status === 404 ? t('notOnLiwa') : t('failed');
      setToast({ id: ++toastIds, text, tone: 'error' });
    }
  }

  return (
    <>
      <button
        type="button"
        className={`${look} ${following ? s.on : ''} ${className ?? ''}`}
        aria-pressed={follows.status === 'ready' ? following : undefined}
        aria-label={following ? t('followingLabel', { name: businessName }) : t('followLabel', { name: businessName })}
        aria-busy={busy || undefined}
        disabled={follows.status === 'loading'}
        onClick={() => void toggle()}
      >
        <IconHeart size={18} fill={following ? 'currentColor' : 'none'} />
        <span>{following ? t('following') : t('follow')}</span>
      </button>
      <ActionToast message={toast} onDone={() => setToast(null)} />
      <NewsSheet
        open={newsOpen}
        onClose={() => setNewsOpen(false)}
        sender={{ kind: 'BUSINESS', businessId, name: businessName }}
        source={newsSource}
      />
    </>
  );
}
