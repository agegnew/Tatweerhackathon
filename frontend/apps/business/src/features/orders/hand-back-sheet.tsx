'use client';

// "Hand back AED 35.00" (biz-sell §2.4 step 2): a cash or card-terminal refund is only finished when the shop gives
// the money back and confirms it here (refunds.confirm_manual + a recent sign-in). The amount is the refund's exact
// amount; the person picks how the sale was paid (preselected from the order when the API tells us).
import { useState } from 'react';
import type { Refund } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, Checkbox, Field, Input, SegmentedControl, Sheet } from '@liwa/ui';
import { api, errorCode, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { ordersCopy } from './copy';
import { ActionError, isDefinitive } from './errors';
import { isStepUpCancelled, useStepUp } from './step-up-sheet';
import p from '@/core/page.module.css';
import s from './orders.module.css';

type How = 'CASH' | 'CARD';

export interface HandBackSheetProps {
  open: boolean;
  onClose: () => void;
  refund: { id: string; amountMinor: number } | null;
  /** The order's payment method when known (CASH / EXTERNAL_CARD). */
  paymentMethod?: string | null;
  onConfirmed: (refund: Refund) => void;
  /** The server says this refund is not a manual one, or it is already finished: refresh the order. */
  onStale: () => void;
}

export function HandBackSheet(props: HandBackSheetProps) {
  if (!props.open || !props.refund) return null;
  return <HandBackForm {...props} refund={props.refund} />;
}

function HandBackForm({ open, onClose, refund, paymentMethod, onConfirmed, onStale }: HandBackSheetProps & { refund: { id: string; amountMinor: number } }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const { businessId } = useBusiness();
  const intent = useIntentKey();
  const stepUp = useStepUp();
  const [how, setHow] = useState<How>(paymentMethod === 'EXTERNAL_CARD' ? 'CARD' : 'CASH');
  const [ticked, setTicked] = useState(false);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setProblem(null);
    setError(null);
    if (how === 'CASH' && !ticked) return setProblem(t('handBack.tickFirst'));
    if (how === 'CARD' && !reference.trim()) return setProblem(t('handBack.refFirst'));
    const body =
      how === 'CASH'
        ? { returnedMinor: refund.amountMinor, cashReturnedConfirmed: true as const, reason: '' }
        : { returnedMinor: refund.amountMinor, terminalRefundReference: reference.trim().slice(0, 200), reason: '' };
    const key = intent.keyFor({ id: refund.id, ...body });
    setBusy(true);
    try {
      const res = await stepUp.run(() =>
        api.post<{ data: Refund }>(`/businesses/${businessId}/refunds/${refund.id}/confirm-manual-return`, body, { idempotencyKey: key, quiet: true }),
      );
      intent.reset();
      onConfirmed(res.data);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      if (isDefinitive(err)) intent.reset();
      const code = errorCode(err);
      if (code === 'TERMINAL_REFERENCE_REQUIRED') {
        setHow('CARD');
        setNote(t('handBack.paidByCard'));
      } else if (code === 'CASH_RETURN_UNCONFIRMED' && how === 'CARD') {
        setHow('CASH');
        setNote(t('handBack.paidByCash'));
      } else if (code === 'PROVIDER_REFUND' || code === 'REFUND_ALREADY_CONFIRMED' || code === 'REFUND_NOT_PENDING') {
        onStale();
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('handBack.title', { amount: f.money(refund.amountMinor) })}
      description={t('handBack.body')}
      variant="bottom"
      size="s"
      dismissible={!busy}
      footer={
        <Button variant="green" size="l" block loading={busy} onClick={() => void confirm()}>
          {t('handBack.confirm')}
        </Button>
      }
    >
      <form
        className={s.sheetForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <SegmentedControl<How>
          label={t('handBack.how')}
          value={how}
          onChange={(v) => {
            setHow(v);
            setProblem(null);
          }}
          options={[
            { value: 'CASH', label: t('handBack.cash') },
            { value: 'CARD', label: t('handBack.card') },
          ]}
        />
        {note && <p className={p.muted}>{note}</p>}
        {how === 'CASH' ? (
          <Checkbox label={t('handBack.cashTick')} checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
        ) : (
          <Field label={t('handBack.terminalRef')} hint={t('handBack.terminalHint')}>
            <Input
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="done"
              maxLength={200}
              dir="ltr"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              data-autofocus
            />
          </Field>
        )}
        {problem && (
          <p className={p.danger} role="alert">
            {problem}
          </p>
        )}
        <ActionError error={error} />
      </form>
      {stepUp.sheet}
    </Sheet>
  );
}
