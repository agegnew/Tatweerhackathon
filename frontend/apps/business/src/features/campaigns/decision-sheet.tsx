'use client';

// Decline an invitation or leave (withdraw from) a campaign (biz-money §2.2.3): a ConfirmSheet with a required reason
// (1–1000 characters) and quick-reason chips that fill the text.
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { ConfirmSheet, ErrorState, Field, Textarea } from '@liwa/ui';
import { errorCode, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { kit, type Participation } from '@/features/money';
import { answerWithReason, useAnswerErrorText } from './answers';
import { campCopy } from './copy';
import s from './campaigns.module.css';

const REASONS = ['stock', 'hub', 'payout', 'other'] as const;

export interface DecisionSheetProps {
  kind: 'decline' | 'leave';
  open: boolean;
  onClose: () => void;
  participationId: string;
  onDone: (participation: Participation) => void;
  onStateError: (err: unknown) => void;
}

export function DecisionSheet({ kind, open, onClose, participationId, onDone, onStateError }: DecisionSheetProps) {
  const t = useT(campCopy);
  const { businessId } = useBusiness();
  const answerText = useAnswerErrorText();
  const intent = useIntentKey();
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<(typeof REASONS)[number] | null>(null);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const trimmed = reason.trim();
  const leave = kind === 'leave';

  async function confirm() {
    setTouched(true);
    if (!trimmed) return;
    const body = { reason: trimmed };
    setError(null);
    try {
      const saved = await answerWithReason(businessId, participationId, leave ? 'withdraw' : 'decline', trimmed, intent.keyFor(body));
      intent.reset();
      onDone(saved);
    } catch (err) {
      setError(err);
      const code = errorCode(err) ?? '';
      if (code === 'INVALID_TRANSITION' || code === 'CAMPAIGN_VERSION_STALE' || code === 'CAMPAIGN_STATE_CONFLICT') onStateError(err);
      throw err;
    }
  }

  const pick = (r: (typeof REASONS)[number]) => {
    setPicked(r);
    setReason(r === 'other' ? '' : t(`decision.reasons.${r}`));
    setTouched(false);
  };

  return (
    <ConfirmSheet
      open={open}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title={leave ? t('decision.leaveTitle') : t('decision.declineTitle')}
      body={leave ? t('decision.leaveBody') : t('decision.declineBody')}
      effects={leave ? [t('decision.leaveAlso')] : undefined}
      confirmLabel={leave ? t('decision.leaveConfirm') : t('decision.declineConfirm')}
      tone="danger"
      onConfirm={confirm}
      error={error !== null ? <ErrorState error={error} title={answerText(error) ?? undefined} /> : undefined}
    >
      <div className={s.terms}>
        <div className={kit.chips} role="group" aria-label={t('decision.reasonsLabel')}>
          {REASONS.map((r) => (
            <button key={r} type="button" className={kit.chip} aria-pressed={picked === r} onClick={() => pick(r)}>
              {t(`decision.reasons.${r}`)}
            </button>
          ))}
        </div>
        <Field label={t('decision.reason')} hint={t('decision.reasonHint')} error={touched && !trimmed ? t('decision.reasonRequired') : undefined} required>
          <Textarea
            value={reason}
            maxLength={1000}
            rows={3}
            enterKeyHint="done"
            onChange={(e) => {
              setReason(e.target.value);
              setTouched(false);
            }}
            data-autofocus={picked === 'other' || undefined}
          />
        </Field>
      </div>
    </ConfirmSheet>
  );
}
