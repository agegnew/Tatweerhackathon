'use client';

// Home delivery for one existing location: on or off, and the fee the visitor pays. It has its own route and saves on
// its own (the location itself is a full replacement with a version), so it never mixes with unsaved location changes.
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Input, Skeleton, Toggle, toast } from '@liwa/ui';
import { api } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { useQuery } from '@/core/query';
import { feeInput, parseFee, type FulfillmentOptions } from './delivery-fee';
import { branchesCopy } from './copy';
import b from './branches.module.css';

export function HomeDelivery({ branchId }: { branchId: string }) {
  const t = useT(branchesCopy);
  const { businessId } = useBusiness();
  const saved = useQuery<{ data: FulfillmentOptions }>(`${businessId}.fulfillment.${branchId}`, (signal) =>
    api.get(`/businesses/${businessId}/management/branches/${branchId}/fulfillment`, { signal }),
  );
  const options = saved.data?.data;

  return (
    <section className={p.stack} aria-labelledby={`delivery-${branchId}`}>
      <div className={p.stackTight}>
        <h3 id={`delivery-${branchId}`} className={b.subTitle}>
          {t('delivery.title')}
        </h3>
        <p className={`${p.muted} ${p.small}`}>{t('delivery.body')}</p>
      </div>
      {options ? (
        <DeliveryForm
          key={`${options.delivery}-${options.deliveryFeeMinor}`}
          options={options}
          save={async (next) => {
            const res = await api.put<{ data: FulfillmentOptions }>(`/businesses/${businessId}/branches/${branchId}/fulfillment`, next);
            saved.setData(res);
            toast.success(res.data.delivery ? t('delivery.on') : t('delivery.off'));
          }}
        />
      ) : saved.error ? (
        <ErrorState error={saved.error} onRetry={saved.reload} />
      ) : (
        <Skeleton height={52} />
      )}
    </section>
  );
}

function DeliveryForm({ options, save }: { options: FulfillmentOptions; save: (next: FulfillmentOptions) => Promise<void> }) {
  const t = useT(branchesCopy);
  const [delivery, setDelivery] = useState(options.delivery);
  const [fee, setFee] = useState(feeInput(options.deliveryFeeMinor));
  const [problem, setProblem] = useState<string | undefined>();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const changed = delivery !== options.delivery || (delivery && parseFee(fee) !== options.deliveryFeeMinor);

  async function submit() {
    const minor = delivery ? parseFee(fee) : options.deliveryFeeMinor;
    if (minor === null) {
      setProblem(t('delivery.feeError'));
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      // Turning delivery off always leaves pickup on: a branch must offer one way to get the order.
      await save({ pickup: delivery ? options.pickup : true, delivery, deliveryFeeMinor: minor });
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Toggle checked={delivery} onChange={setDelivery} label={t('delivery.toggle')} disabled={busy} />
      {delivery && (
        <Field label={t('delivery.fee')} hint={t('delivery.feeHint')} error={problem}>
          <Input
            inputMode="decimal"
            autoComplete="off"
            dir="ltr"
            startAdornment="AED"
            value={fee}
            disabled={busy}
            onChange={(e) => {
              setFee(e.target.value);
              setProblem(undefined);
            }}
          />
        </Field>
      )}
      {failure !== null && <ErrorState error={failure} />}
      {changed && (
        <div>
          <Button type="button" variant="secondary" onClick={() => void submit()} loading={busy} loadingLabel={t('editor.saving')}>
            {t('delivery.save')}
          </Button>
        </div>
      )}
    </>
  );
}
