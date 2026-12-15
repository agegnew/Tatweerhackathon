'use client';

// Cash or card-terminal payment taken by the shop (biz-sell §2.2 "Manual payment panel", UF-004). One request
// finishes the sale (handoverConfirmed: true → order COMPLETED). The Idempotency-Key belongs to the exact body: a
// network failure or timeout retries the SAME body with the SAME key (1 s, 2 s, 4 s), then re-reads the sale, so a
// cash sale is never repeated. "Change to give" is display only; the server checks the tender.
import { useMemo, useState } from 'react';
import type { Checkout, ManualSaleResult, PaymentAttempt } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, Checkbox, Field, Input, SegmentedControl } from '@liwa/ui';
import { filsToInput, toFils } from '@liwa/utils';
import { api, errorCode, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { ActionError, isDefinitive } from '@/features/orders';
import { payCopy } from './copy';
import { MANUAL_METHODS } from './derive-sale-state';
import s from './sell.module.css';

type Method = 'CASH' | 'EXTERNAL_CARD';

export interface ManualPaymentPanelProps {
  checkout: Checkout;
  attempt: PaymentAttempt | null;
  /** Re-read the sale (and its attempt) after a conflict or a lost connection. */
  reread: () => Promise<{ checkout: Checkout; attempt: PaymentAttempt | null } | null>;
  onPaid: (result: ManualSaleResult, tender: { tenderedMinor: number; changeMinor: number } | null) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Quick cash amounts: the exact total, then the next 10 / 50 / 100 / 200 AED notes above it (up to three). */
export function cashChips(totalMinor: number): number[] {
  const steps = [1000, 5000, 10000, 20000, 50000];
  const out: number[] = [];
  for (const step of steps) {
    const v = Math.ceil(totalMinor / step) * step;
    if (v > totalMinor && !out.includes(v)) out.push(v);
    if (out.length === 3) break;
  }
  return out;
}

function manualAttemptOf(checkout: Checkout, attempt: PaymentAttempt | null): PaymentAttempt | null {
  return attempt && attempt.id === checkout.paymentAttemptId && MANUAL_METHODS.has(attempt.method) ? attempt : null;
}

export function ManualPaymentPanel({ checkout, attempt, reread, onPaid }: ManualPaymentPanelProps) {
  const t = useT(payCopy);
  const f = useFormat();
  const { businessId } = useBusiness();
  const { keyFor, reset } = useIntentKey();
  const manual = manualAttemptOf(checkout, attempt);
  const preselect: Method | undefined = manual ? (manual.method as Method) : undefined;
  const [method, setMethod] = useState<Method>(preselect ?? 'CASH');
  const [tender, setTender] = useState('');
  const [reference, setReference] = useState('');
  const [ticked, setTicked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  // The customer chose a method on their phone: follow it (adjusting state while rendering, no effect).
  const [followed, setFollowed] = useState(preselect);
  if (preselect !== followed) {
    setFollowed(preselect);
    if (preselect) setMethod(preselect);
  }

  const total = checkout.money.totalMinor;
  const tenderedMinor = toFils(tender);
  const change = tenderedMinor !== null && tenderedMinor >= total ? tenderedMinor - total : null;
  const chips = useMemo(() => cashChips(total), [total]);

  function buildBody(c: Checkout, a: PaymentAttempt | null) {
    const m = manualAttemptOf(c, a);
    return {
      method,
      ...(method === 'CASH' ? { tenderedMinor: tenderedMinor ?? 0 } : { terminalReference: reference.trim().slice(0, 200) }),
      handoverConfirmed: true as const,
      acceptedVersion: c.version,
      ...(m ? { paymentAttemptId: m.id } : {}),
    };
  }

  async function send(body: ReturnType<typeof buildBody>, recover: boolean): Promise<void> {
    const key = keyFor({ checkoutId: checkout.id, ...body });
    const url = `/businesses/${businessId}/checkouts/${checkout.id}/confirm-manual-payment`;
    let lastError: unknown = null;
    for (let i = 0; i <= 3; i++) {
      try {
        const res = await api.post<{ data: ManualSaleResult }>(url, body, { idempotencyKey: key });
        reset();
        setRetry(0);
        onPaid(res.data, 'tenderedMinor' in body ? { tenderedMinor: body.tenderedMinor, changeMinor: body.tenderedMinor - total } : null);
        return;
      } catch (err) {
        lastError = err;
        if (isDefinitive(err) || i === 3) break;
        setRetry(i + 1);
        await sleep(1000 * 2 ** i);
      }
    }
    setRetry(0);
    const err = lastError;
    if (!isDefinitive(err)) {
      // No answer after three tries: the sale may be paid already. Read it before saying anything.
      const fresh = await reread().catch(() => null);
      if (fresh?.checkout.status === 'PAID') return;
      setError(err);
      return;
    }
    reset();
    const code = errorCode(err);
    if (recover && (code === 'VERSION_CONFLICT' || code === 'PAYMENT_ATTEMPT_MISMATCH')) {
      const fresh = await reread().catch(() => null);
      if (!fresh || fresh.checkout.status === 'PAID') return;
      if (fresh.checkout.status === 'OPEN' || fresh.checkout.status === 'PAYMENT_PENDING') return send(buildBody(fresh.checkout, fresh.attempt), false);
    }
    if (code === 'CHECKOUT_ALREADY_PAID' || code === 'CHECKOUT_STATE_CONFLICT' || code === 'PAYMENT_UNRESOLVED') {
      const fresh = await reread().catch(() => null);
      if (fresh?.checkout.status === 'PAID') return;
    }
    if (code === 'TERMINAL_REFERENCE_REQUIRED') setMethod('EXTERNAL_CARD');
    setError(err);
  }

  async function confirm() {
    setProblem(null);
    setError(null);
    if (method === 'CASH' && (tenderedMinor === null || tenderedMinor <= 0)) return setProblem(t('tenderFirst'));
    if (method === 'EXTERNAL_CARD' && !reference.trim()) return setProblem(t('refFirst'));
    if (!ticked) return setProblem(t('tickFirst'));
    setBusy(true);
    try {
      await send(buildBody(checkout, attempt), true);
    } finally {
      setBusy(false);
    }
  }

  const label = method === 'CASH' ? t('confirmCash', { amount: f.money(total) }) : t('confirmCard', { amount: f.money(total) });

  return (
    <form
      className={s.manual}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void confirm();
      }}
    >
      <SegmentedControl<Method>
        label={t('how')}
        value={method}
        onChange={(v) => {
          setMethod(v);
          setProblem(null);
          setError(null);
        }}
        options={[
          { value: 'CASH', label: t('cash') },
          { value: 'EXTERNAL_CARD', label: t('terminal') },
        ]}
      />
      {method === 'CASH' ? (
        <>
          <Field label={t('received')}>
            <Input
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              startAdornment="AED"
              className={s.money}
              value={tender}
              onChange={(e) => setTender(e.target.value)}
              data-autofocus
            />
          </Field>
          <div className={s.tenderChips} role="group" aria-label={t('received')}>
            <button type="button" className={s.chip} aria-pressed={tenderedMinor === total} onClick={() => setTender(filsToInput(total))}>
              {t('exact')}
            </button>
            {chips.map((v) => (
              <button key={v} type="button" className={s.chip} aria-pressed={tenderedMinor === v} onClick={() => setTender(filsToInput(v))}>
                {f.number(v / 100)}
              </button>
            ))}
          </div>
          {change !== null && (
            <p className={s.change} aria-live="polite">
              {t('change', { amount: f.money(change) })}
            </p>
          )}
        </>
      ) : (
        <Field label={t('terminalRef')} hint={t('terminalHint')}>
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={200}
            dir="ltr"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
      )}
      <Checkbox label={t('tick')} checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
      {problem && (
        <p className={s.problem} role="alert">
          {problem}
        </p>
      )}
      {error ? <ActionError error={error} /> : null}
      <Button type="submit" variant="green" size="l" block loading={busy} loadingLabel={retry > 0 ? t('retrying', { count: retry }) : undefined}>
        {label}
      </Button>
    </form>
  );
}

export const isManualAttempt = (a: Pick<PaymentAttempt, 'method'> | null | undefined) => !!a && MANUAL_METHODS.has(a.method);
