'use client';

// "Unpublish this post?" (biz-engage §3.3): a required reason (1–1000), chips pre-fill it. Visitors stop seeing the
// post at once; the reason is audited and never public.
import { useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { ConfirmSheet, Field, Textarea } from '@liwa/ui';
import { sharedStyles as sh } from '../shared/ui';
import { postsCopy } from './copy';

type Reason = 'soldOut' | 'mistake' | 'closed' | 'other';
const REASONS: readonly Reason[] = ['soldOut', 'mistake', 'closed', 'other'];
const PREFILLED: ReadonlyArray<Exclude<Reason, 'other'>> = ['soldOut', 'mistake', 'closed'];

export function UnpublishSheet({
  open,
  onClose,
  onConfirm,
  busy,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<unknown>;
  busy?: boolean;
  error?: ReactNode;
}) {
  const t = useT(postsCopy);
  const [chosen, setChosen] = useState<Reason | null>(null);
  const [text, setText] = useState('');
  const reason = text.trim();

  function choose(r: Reason) {
    setChosen(r);
    const own = !!reason && !PREFILLED.some((x) => text === t(`unpublish.reasonText.${x}`));
    if (r !== 'other' && !own) setText(t(`unpublish.reasonText.${r}`));
  }

  return (
    <ConfirmSheet
      open={open}
      onClose={onClose}
      title={t('unpublish.title')}
      body={t('unpublish.body')}
      confirmLabel={t('unpublish.confirm')}
      tone="danger"
      busy={busy}
      error={error}
      confirmDisabled={reason.length < 1}
      onConfirm={() => onConfirm(reason)}
    >
      <div role="group" aria-label={t('unpublish.reason')} className={sh.chips}>
        {REASONS.map((r) => (
          <button key={r} type="button" className={sh.chip} aria-pressed={chosen === r} onClick={() => choose(r)}>
            {t(`unpublish.reasons.${r}`)}
          </button>
        ))}
      </div>
      <Field label={t('unpublish.reason')} hint={reason ? undefined : t('unpublish.needReason')}>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={3} dir="auto" autoComplete="off" />
      </Field>
    </ConfirmSheet>
  );
}
