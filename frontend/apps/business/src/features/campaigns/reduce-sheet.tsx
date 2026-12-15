'use client';

// Reduce committed stock on the live version (biz-money §2.2.2): same products, payouts and max per box; only lower
// allocations (the stepper's max is the current value, min 1). Going to 0 is not allowed: "Leave campaign" instead.
// 409 ALLOCATION_BELOW_OBLIGATIONS puts the minimum under the row.
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Notice, Sheet } from '@liwa/ui';
import { errorCode, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import type { Participation, ParticipationDetail } from '@/features/money';
import { acceptTerms, useAnswerErrorText } from './answers';
import { parseWhole, rowErrorsFromServer, type RowErrors } from './commitment';
import { campCopy } from './copy';
import { NumberField } from './number-field';
import { useItemName } from './terms-blocks';
import type { Catalog } from './use-participation';
import s from './campaigns.module.css';

export interface ReduceSheetProps {
  open: boolean;
  onClose: () => void;
  detail: ParticipationDetail;
  catalog: Catalog | undefined;
  onDone: (participation: Participation) => void;
  onStateError: (err: unknown) => void;
}

const keyOf = (x: { variantId: string; branchId: string }) => `${x.variantId}:${x.branchId}`;

export function ReduceSheet({ open, onClose, detail, catalog, onDone, onStateError }: ReduceSheetProps) {
  const t = useT(campCopy);
  const fmt = useFormat();
  const { businessId, branches } = useBusiness();
  const answerText = useAnswerErrorText();
  const intent = useIntentKey();
  const itemName = useItemName(catalog, detail.campaignTerms);
  const products = detail.participation.products;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(products.map((x) => [keyOf(x), String(x.allocatedQuantity)])));
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const next = products.map((x) => {
    const n = parseWhole(values[keyOf(x)] ?? '') ?? x.allocatedQuantity;
    return { ...x, allocatedQuantity: Math.min(x.allocatedQuantity, Math.max(1, n)) };
  });
  const lowered = next.some((x, i) => x.allocatedQuantity < products[i].allocatedQuantity);

  async function save() {
    const body = { campaignVersion: detail.participation.campaignVersion, termsHash: detail.participation.termsHash ?? '', products: next };
    setBusy(true);
    setError(null);
    setRowErrors({});
    try {
      const saved = await acceptTerms(businessId, detail.participation.id, body, intent.keyFor(body));
      intent.reset();
      onDone(saved);
    } catch (err) {
      const code = errorCode(err) ?? '';
      if (code === 'ALLOCATION_BELOW_OBLIGATIONS' && isApiError(err)) {
        const rows = products.map((x) => ({ key: keyOf(x), variantId: x.variantId, branchId: x.branchId, included: true }));
        setRowErrors(rowErrorsFromServer(code, err.details, rows, rows.map((r) => r.key)));
      } else {
        setError(err);
        if (code === 'TERMS_HASH_MISMATCH' || code === 'CAMPAIGN_VERSION_STALE' || code === 'INVALID_TRANSITION' || code === 'CAMPAIGN_STATE_CONFLICT') onStateError(err);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title={t('reduce.title')}
      description={t('reduce.intro')}
      footer={
        <Button variant="primary" size="l" block loading={busy} disabled={!lowered} onClick={() => void save()}>
          {t('reduce.save')}
        </Button>
      }
    >
      <div className={s.terms}>
        <ul className={s.reduceRows}>
          {products.map((x) => {
            const k = keyOf(x);
            const e = rowErrors[k]?.units;
            const where = branches.find((b) => b.id === x.branchId)?.name;
            return (
              <li key={k} className={s.reduceRow}>
                <p className={s.productName}>
                  {itemName(x.variantId)}
                  {where ? <span className={s.productMeta}> · {where}</span> : null}
                </p>
                <p className={s.productMeta}>{t('reduce.line', { payout: fmt.money(x.payoutPerUnitMinor), max: x.maxPerBox })}</p>
                <Field
                  label={t('form.units')}
                  hint={t('reduce.now', { n: fmt.number(x.allocatedQuantity) })}
                  error={e ? (e.code === 'below' ? t('form.errors.below', { n: e.vars?.n ?? 0 }) : t('form.errors.belowUnknown')) : undefined}
                >
                  <NumberField
                    value={values[k] ?? ''}
                    onChange={(v) => setValues((prev) => ({ ...prev, [k]: v }))}
                    min={1}
                    max={x.allocatedQuantity}
                  />
                </Field>
              </li>
            );
          })}
        </ul>
        <p className={s.productMeta}>{lowered ? t('reduce.zero') : t('reduce.nothing')}</p>
        {error !== null && (
          <Notice tone="danger" live>
            {answerText(error) ?? <ErrorState error={error} />}
          </Notice>
        )}
      </div>
    </Sheet>
  );
}
