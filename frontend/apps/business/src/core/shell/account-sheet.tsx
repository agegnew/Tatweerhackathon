'use client';

// The avatar menu: who is signed in and in which role (13-UI-UX §3 "current staff identity"), then the account rows.
import { Avatar, Badge, Sheet } from '@liwa/ui';
import { useBusiness } from '../business';
import { useCoreT } from '../labels';
import { useSession } from '../session';
import { AccountRows } from './account-rows';
import { useScopeLabel } from './scope';
import s from './shell.module.css';

export function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useCoreT();
  const { me } = useSession();
  const biz = useBusiness();
  const scopeLabel = useScopeLabel();
  return (
    <Sheet open={open} onClose={onClose} title={t('shell.account')} variant="bottom" size="s">
      <div className={s.identity}>
        <Avatar name={me?.displayName} size={48} />
        <div className={s.rowText}>
          <span className={s.userName} dir="auto">
            {me?.displayName}
          </span>
          <span className={s.rowMeta}>
            <Badge tone={biz.role === 'OWNER' ? 'ink' : 'neutral'}>{t(`role.${biz.role}`)}</Badge>
            <span className={s.rowSub}>{scopeLabel(biz.membership, biz.branches)}</span>
          </span>
        </div>
      </div>
      <AccountRows onNavigate={onClose} />
    </Sheet>
  );
}
