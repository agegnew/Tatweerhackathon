'use client';

// The unread signals, composed by the app layer into the shell (core may not import features):
//   NotificationsBell  desktop top bar, before the avatar: a 40px link to /notifications with a green dot
//   NotificationsDot   a small dot for the phone tab bar's Account tab (phones have no top bar)
//   UnreadBadge        "3 new" for the Notifications row on /account
// All three render nothing for guests. The number lives in the accessible name only (Nati's chrome stays quiet).
import Link from 'next/link';
import { useT } from '@liwa/i18n';
import { IconBell } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { bellCopy } from './copy';
import n from './notifications.module.css';
import { useUnreadCount } from './unread-store';

export function NotificationsBell() {
  const t = useT(bellCopy);
  const { count, capped, signedIn } = useUnreadCount();
  if (!signedIn) return null;
  const label = capped ? t('labelCapped') : count > 0 ? t('labelUnread', { count }) : t('label');
  return (
    <Link href="/notifications" className={n.bell} aria-label={label} title={t('label')}>
      <IconBell size={20} />
      {count > 0 && <span className={n.bellDot} aria-hidden="true" />}
    </Link>
  );
}

export function NotificationsDot({ className }: { className?: string }) {
  const t = useT(bellCopy);
  const { count, capped, signedIn } = useUnreadCount();
  if (!signedIn || count === 0) return null;
  return (
    <span className={`${n.tabDot} ${className ?? ''}`}>
      <span className={u.srOnly}>{capped ? t('dotCapped') : t('dot', { count })}</span>
    </span>
  );
}

export function UnreadBadge({ className }: { className?: string }) {
  const t = useT(bellCopy);
  const { count, capped, signedIn } = useUnreadCount();
  if (!signedIn || count === 0) return null;
  return <span className={`${u.pill} ${u.pillGreen} ${className ?? ''}`}>{capped ? t('countCapped') : t('count', { count })}</span>;
}
