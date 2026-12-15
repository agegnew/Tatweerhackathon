'use client';

// "Order again" on an earlier in-person or online order (not on Liwa Box parts). Reads the business, its branch and
// its products as they are now, rebuilds the basket at today's prices and stock, asks before replacing another
// business's basket, then opens /checkout, where the changes are highlighted. Rendered by cust-pay's order page.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { api, type Page } from '@/core/api';
import { cart, useCart } from '@/core/cart';
import { ConfirmSheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { businessName, type Branch, type Business, type Product } from '@/features/discovery/data';
import { reorderCopy } from './copy';
import { REORDER_NOTES_KEY, type ReorderNotes } from './freshness';
import { planReorder, type ReorderPlan } from './reorder';
import { writeStored } from './stored';
import type { OrderSummary } from './types';
import c from './checkout.module.css';

export interface ReorderButtonProps {
  order: Pick<OrderSummary, 'businessId' | 'channel' | 'lines'>;
  /** Default: a full-width secondary button. */
  className?: string;
}

export function ReorderButton({ order, className }: ReorderButtonProps) {
  const t = useT(reorderCopy);
  const describe = useDescribeError();
  const router = useRouter();
  const basket = useCart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<ReorderPlan | null>(null);

  const eligible = order.channel !== 'BOX' && order.lines.some((l) => l.variantId);
  if (!eligible) return null;

  function apply(plan: ReorderPlan) {
    cart.clear();
    for (const l of plan.lines) cart.setQuantity(plan.owner, l.line, l.quantity);
    const notes: ReorderNotes = { businessId: plan.owner.businessId, notes: plan.notes };
    writeStored('session', REORDER_NOTES_KEY, notes);
    router.push('/checkout');
  }

  async function start() {
    setBusy(true);
    setError('');
    try {
      const id = encodeURIComponent(order.businessId);
      const [biz, branches, products] = await Promise.all([
        api.get<{ data: Business }>(`/businesses/${id}`),
        api.get<Page<Branch>>(`/businesses/${id}/branches`),
        api.get<Page<Product>>(`/businesses/${id}/products?limit=50`),
      ]);
      const branch = branches.data[0];
      if (!branch || biz.data.status !== 'VERIFIED') {
        setError(t('closed'));
        return;
      }
      const plan = planReorder(order, products.data, { id: branch.id, name: branch.name }, businessName(biz.data));
      if (plan.lines.length === 0) {
        setError(t('nothing'));
        return;
      }
      if (basket && basket.lines.length > 0 && basket.businessId !== order.businessId) setPending(plan);
      else apply(plan);
    } catch (err) {
      setError(describe(err)?.title ?? '');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={c.reorder}>
      <button
        type="button"
        className={className ?? `${u.btn} ${u.btnSecondary} ${u.btnBlock}`}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void start()}
      >
        {busy ? t('busy') : t('button')}
      </button>
      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}
      <ConfirmSheet
        open={pending !== null}
        onClose={() => setPending(null)}
        title={t('replaceTitle')}
        body={t('replaceBody', { business: basket?.businessName ?? '' })}
        confirmLabel={t('replaceConfirm')}
        cancelLabel={t('keep')}
        tone="danger"
        onConfirm={() => {
          const plan = pending;
          setPending(null);
          if (plan) apply(plan);
        }}
      />
    </div>
  );
}
