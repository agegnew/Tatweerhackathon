'use client';

// /business/[businessId] (biz-core §3.5): what needs doing now.
//   DRAFT / REJECTED / PENDING_REVIEW → the setup checklist (and the review note when there is one);
//   VERIFIED → Today (sales, open orders) and quick actions;
//   SUSPENDED / ARCHIVED → the way to the existing orders.
// REJECTED, "changes requested" and SUSPENDED also get "Talk to the region team" (appeal path).
// `cards` is the slot for the other areas' Home cards (campaign invitations, settlements, reviews to answer); the
// route composes them so this feature never imports another area's code.
import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { StatusChip } from '@liwa/ui';
import { useBusiness } from '@/core/business';
import { useCoreT } from '@/core/labels';
import { useSession } from '@/core/session';
import { useScopeLabel } from '@/core/shell/scope';
import { AppealCard } from './appeal-card';
import { homeCopy } from './copy';
import h from './home.module.css';
import { ReviewNote } from './review-note';
import { SetupChecklist } from './setup-checklist';
import { QuickActions, TodayCard } from './today-card';

export function HomePage({ cards }: { cards?: ReactNode }) {
  const t = useT(homeCopy);
  const tc = useCoreT();
  const { me } = useSession();
  const biz = useBusiness();
  const scopeLabel = useScopeLabel();
  const { status, needsChanges } = biz;
  const setup = status === 'DRAFT' || status === 'REJECTED' || status === 'PENDING_REVIEW';
  const appeal = status === 'SUSPENDED' ? 'SUSPENDED' : status === 'REJECTED' ? 'REJECTED' : needsChanges ? 'NEEDS_CHANGES' : null;

  return (
    <div className={h.page}>
      <header className={h.hello}>
        <h1 className={h.helloTitle}>{t('greeting', { name: `\u2068${me?.displayName ?? ''}\u2069` })}</h1>
        <div className={h.helloMeta}>
          <StatusChip family="Business" value={status} label={needsChanges ? tc('banner.needsChangesChip') : undefined} />
          <span className={h.helloRole}>
            {t('roleLine', { role: tc(`role.${biz.role}`), scope: scopeLabel(biz.membership, biz.branches) })}
          </span>
        </div>
      </header>

      <div className={h.columns}>
        <div className={h.stack}>
          <ReviewNote />
          {setup && <SetupChecklist />}
          {status === 'VERIFIED' && <TodayCard />}
          {(status === 'SUSPENDED' || status === 'ARCHIVED') && <QuickActions ordersOnly />}
        </div>
        <div className={h.stack}>
          {appeal && <AppealCard reason={appeal} />}
          {cards}
        </div>
      </div>
    </div>
  );
}
