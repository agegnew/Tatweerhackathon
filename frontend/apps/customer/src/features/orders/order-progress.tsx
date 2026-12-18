'use client';

// Mode-aware order progress (FE-029, _critic §2.18: the one progress component, with PREPARING and a banner slot).
//   HANDOVER (bought at the stall):  Paid → Handed over
//   PICKUP (ordered ahead):          Confirmed → Being prepared → Ready for pickup → Collected
//   MERCHANT_DELIVERY:               Confirmed → Being prepared → Ready → On the way → Delivered
//   HUB_* / SPLIT_SHIPPING (box):    one status line plus the hub's instructions
// The step comes from `order.status` only: the customer never moves it. A PICKUP order marked SHIPPED shows as Ready.
import type { ReactNode } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { demoText } from '@/core/demo-text';
import { IconAlert, IconCheck, IconInfo } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { ordersCopy } from './copy';
import o from './orders.module.css';
import { useOrderLabels } from './payment-label';
import { BOX_MODES, showsReference, stepIndex, STEPS } from './progress-steps';
import type { Order } from './types';

export function OrderProgress({ order, banner }: { order: Order; banner?: ReactNode }) {
  const t = useT(ordersCopy);
  const { locale } = useLocale();
  const labels = useOrderLabels();
  const f = order.fulfillment;
  const mode = f?.mode ?? (order.channel === 'IN_STORE' ? 'HANDOVER' : '');
  const remote = mode === 'PICKUP' || mode === 'MERCHANT_DELIVERY';

  let body: ReactNode;
  if (order.status === 'CANCELLED') {
    body = (
      <p className={`${u.notice} ${o.cancelled}`}>
        <IconAlert size={18} />
        <span>{t('progress.cancelled')}</span>
      </p>
    );
  } else if (BOX_MODES.has(mode)) {
    body = (
      <div className={u.stack} style={{ gap: '0.35rem' }}>
        <p className={u.h3}>{labels.status(order.status)}</p>
        {f?.assignedOperatorDisplayName && <p className={`${u.small} ${u.muted}`}>{t('progress.handledBy', { name: f.assignedOperatorDisplayName })}</p>}
      </div>
    );
  } else {
    const steps = STEPS[mode];
    const at = stepIndex(mode, order.status);
    body =
      steps && at >= 0 ? (
        <ol className={o.steps} aria-label={t('progress.label')}>
          {steps.map((key, i) => {
            const reached = i < at || (i === at && order.status === 'COMPLETED');
            const current = i === at && order.status !== 'COMPLETED';
            return (
              <li
                key={key}
                className={`${o.step} ${reached ? o.stepReached : ''} ${current ? o.stepCurrent : ''} ${i < at ? o.stepLineDone : ''}`}
                aria-current={current ? 'step' : undefined}
              >
                <span className={o.stepDot} aria-hidden="true">
                  {reached ? <IconCheck size={14} /> : null}
                </span>
                <span className={o.stepText}>
                  <span>{t(`progress.${key}`)}</span>
                  {current && <span className={`${u.pill} ${o.nowPill}`}>{t('progress.current')}</span>}
                  {reached && <span className={u.srOnly}>{t('progress.done')}</span>}
                  {key === 'onTheWay' && f?.carrierReference && (i <= at || current) && (
                    <span className={`${u.caption} ${u.muted}`}>{t('progress.carrier', { reference: f.carrierReference })}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={u.notice}>
          <IconInfo size={18} />
          <span>{t('progress.unavailable')}</span>
        </p>
      );
  }

  return (
    <section className={`${u.card} ${u.cardPad} ${o.progressCard}`} aria-label={t('progress.label')}>
      {banner}
      {body}
      {order.status !== 'CANCELLED' && showsReference(order) && (
        <div className={o.collect}>
          <span className={`${u.small} ${u.muted}`}>{t('progress.showReference')}</span>
          <span className={o.reference} dir="ltr">
            {order.reference}
          </span>
        </div>
      )}
      {order.status !== 'CANCELLED' && f?.publicInstructions && <p className={`${u.small} ${u.muted}`}>{demoText(f.publicInstructions, locale)}</p>}
      {remote && (f?.contactPhone || f?.deliveryAddress) && (
        <div className={u.stack} style={{ gap: '0.15rem' }}>
          {/* U+2066/U+2069 isolate the number so "+971 …" keeps its order inside Arabic text. */}
          {f?.contactPhone && <span className={u.small}>{t('progress.yourPhone', { phone: `⁦${f.contactPhone}⁩` })}</span>}
          {f?.deliveryAddress && <span className={u.small}>{t('progress.deliverTo', { address: f.deliveryAddress })}</span>}
        </div>
      )}
      {mode === 'PICKUP' && order.status !== 'CANCELLED' && <span className={`${u.caption} ${u.muted}`}>{t('pickupOnly')}</span>}
    </section>
  );
}
