'use client';

// Stale edit (FE-009): the API answered 412 VERSION_CONFLICT. Shows the fields that differ, "Their version" against
// "Yours", and lets the person choose. Never retried automatically. Used by the profile and the location editor.
import { Button, Sheet } from '@liwa/ui';
import { useCoreT } from './labels';
import p from './page.module.css';
import s from './conflict-sheet.module.css';

export interface ConflictRow {
  label: string;
  theirs: string;
  yours: string;
}

export function ConflictSheet({
  open,
  rows,
  busy,
  onKeepTheirs,
  onUseMine,
  onClose,
}: {
  open: boolean;
  rows: ConflictRow[];
  busy?: boolean;
  onKeepTheirs: () => void;
  onUseMine: () => void;
  onClose: () => void;
}) {
  const t = useCoreT();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('conflict.title')}
      description={t('conflict.body')}
      size="l"
      footer={
        <div className={s.footer}>
          <Button variant="secondary" onClick={onKeepTheirs} disabled={busy}>
            {t('conflict.keepTheirs')}
          </Button>
          <Button variant="primary" onClick={onUseMine} loading={busy}>
            {t('conflict.useMine')}
          </Button>
        </div>
      }
    >
      <div className={s.scroll}>
        <table className={s.table}>
          <thead>
            <tr>
              <th scope="col">{t('conflict.field')}</th>
              <th scope="col">{t('conflict.theirs')}</th>
              <th scope="col">{t('conflict.yours')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td dir="auto">{r.theirs || <span className={p.muted}>{t('conflict.empty')}</span>}</td>
                <td dir="auto">{r.yours || <span className={p.muted}>{t('conflict.empty')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Sheet>
  );
}
