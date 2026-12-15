'use client';

// One sentence under the top bar while the business is not VERIFIED (biz-core §2.7): words + icon + colour, never
// colour alone, and one way forward. "Changes requested" is a DRAFT whose latest review asked for more information.
import { usePathname } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { Banner, TextLink, type MessageTone } from '@liwa/ui';
import { IconAlert, IconArchive, IconClock, IconPencil } from '@liwa/ui/icons';
import type { ReactNode } from 'react';
import { useBusiness } from '../business';
import { coreCopy } from '../copy';
import s from './shell.module.css';

type BannerKey = 'DRAFT' | 'NEEDS_CHANGES' | 'PENDING_REVIEW' | 'REJECTED' | 'SUSPENDED' | 'ARCHIVED';

const LOOK: Record<BannerKey, { tone: MessageTone; icon: ReactNode }> = {
  DRAFT: { tone: 'info', icon: <IconPencil size={18} /> },
  NEEDS_CHANGES: { tone: 'pending', icon: <IconAlert size={18} /> },
  PENDING_REVIEW: { tone: 'pending', icon: <IconClock size={18} /> },
  REJECTED: { tone: 'danger', icon: <IconAlert size={18} /> },
  SUSPENDED: { tone: 'danger', icon: <IconAlert size={18} /> },
  ARCHIVED: { tone: 'neutral', icon: <IconArchive size={18} /> },
};

export function StatusBanner() {
  const t = useT(coreCopy);
  const pathname = usePathname();
  const { status, needsChanges, businessId } = useBusiness();
  if (status === 'VERIFIED') return null;
  const key: BannerKey = needsChanges ? 'NEEDS_CHANGES' : status;
  const home = `/${businessId}`;
  const review = `/${businessId}/profile#review`;

  let action: { href: string; label: string } | null = null;
  if (key === 'DRAFT' && pathname !== home) action = { href: home, label: t('banner.actionDraft') };
  if (key === 'NEEDS_CHANGES') action = { href: review, label: t('banner.actionNeedsChanges') };
  if (key === 'PENDING_REVIEW') action = { href: review, label: t('banner.actionPending') };
  if (key === 'REJECTED') action = { href: review, label: t('banner.actionRejected') };
  if (key === 'SUSPENDED') action = { href: `${home}#appeal`, label: t('banner.actionSuspended') };

  return (
    <div className={s.statusBanner}>
      <Banner
        tone={LOOK[key].tone}
        icon={LOOK[key].icon}
        role="status"
        className={s.banner}
        action={action ? <TextLink href={action.href}>{action.label}</TextLink> : undefined}
      >
        {t(`banner.${key}`)}
      </Banner>
    </div>
  );
}
