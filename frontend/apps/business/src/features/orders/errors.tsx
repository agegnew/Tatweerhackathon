'use client';

// Plain-words messages for the money, order and counter actions (biz-sell §3.13). Unknown codes fall back to the
// shared @liwa/i18n error text through <ErrorState>, which also shows "Reference: 1a2b3c4d" for support.
import { useCallback } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { ErrorState } from '@liwa/ui';
import { isApiError } from '@/core/api';
import { ordersCopy } from './copy';

export interface ErrorContext {
  /** Item name for a variant id (STOCK_CHANGED, VARIANT_UNAVAILABLE). */
  itemName?: (variantId: string) => string | undefined;
  /** The order is a Liwa Box child (FULFILLMENT_UNAVAILABLE wording). */
  box?: boolean;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** `(err, ctx) => sentence | undefined` for the codes this area knows. */
export function useActionErrorText(): (err: unknown, ctx?: ErrorContext) => string | undefined {
  const t = useT(ordersCopy);
  const f = useFormat();
  return useCallback(
    (err: unknown, ctx: ErrorContext = {}) => {
      if (!isApiError(err)) return undefined;
      const d = err.details[0] ?? {};
      const item = typeof d.variantId === 'string' ? ctx.itemName?.(d.variantId) : undefined;
      switch (err.code) {
        case 'NETWORK_ERROR':
        case 'TIMEOUT':
          return t('errors.NETWORK');
        case 'SESSION_REQUIRED':
        case 'SESSION_EXPIRED':
          return t('errors.SESSION');
        case 'PERMISSION_DENIED':
          return t('errors.PERMISSION_DENIED');
        case 'NOT_FOUND':
          return t('errors.NOT_FOUND');
        case 'VERSION_CONFLICT':
          return t('errors.VERSION_CONFLICT');
        case 'IDEMPOTENCY_CONFLICT':
          return t('errors.IDEMPOTENCY_CONFLICT');
        case 'BUSINESS_NOT_OPERATIONAL':
          return t('errors.BUSINESS_NOT_OPERATIONAL');
        case 'BRANCH_UNAVAILABLE':
          return t('errors.BRANCH_UNAVAILABLE');
        case 'VARIANT_UNAVAILABLE':
          return item ? t('errors.VARIANT_UNAVAILABLE', { item }) : t('errors.VARIANT_UNAVAILABLE_PLAIN');
        case 'STOCK_CHANGED': {
          const available = num(d.available);
          return item && available !== undefined ? t('errors.STOCK_CHANGED', { item, available }) : t('errors.STOCK_CHANGED_PLAIN');
        }
        case 'PRICE_CHANGED':
          return t('errors.PRICE_CHANGED');
        case 'INELIGIBLE': {
          if (d.field === 'offerId' || d.field === undefined) {
            if (d.reason === 'MINIMUM_SPEND_NOT_MET' && num(d.minimumSpendMinor) !== undefined) {
              return t('errors.MINIMUM_SPEND_NOT_MET', { amount: f.money(num(d.minimumSpendMinor)!) });
            }
            if (d.reason === 'OFFER_CAP_REACHED') return t('errors.OFFER_CAP_REACHED');
            if (d.field === 'offerId') return t('errors.INELIGIBLE_OFFER');
          }
          return /program/i.test(err.message) ? t('errors.NO_PROGRAM') : undefined;
        }
        case 'ZERO_TOTAL_USE_REDEMPTION':
          return t('errors.ZERO_TOTAL_USE_REDEMPTION');
        case 'AMOUNT_OUT_OF_RANGE':
          return t('errors.AMOUNT_OUT_OF_RANGE');
        case 'CHECKOUT_STATE_CONFLICT':
          return t('errors.CHECKOUT_STATE_CONFLICT');
        case 'CHECKOUT_EXPIRED':
          return t('errors.CHECKOUT_EXPIRED');
        case 'CHECKOUT_ALREADY_CLAIMED':
          return t('errors.CHECKOUT_ALREADY_CLAIMED');
        case 'PAYMENT_ALREADY_PENDING':
        case 'PAYMENT_UNRESOLVED':
          return t('errors.PAYMENT_PENDING');
        case 'CHECKOUT_ALREADY_PAID':
          return t('errors.CHECKOUT_ALREADY_PAID');
        case 'PAYMENT_ATTEMPT_MISMATCH':
          return t('errors.PAYMENT_ATTEMPT_MISMATCH');
        case 'TENDER_INSUFFICIENT': {
          const total = num(d.totalMinor);
          return total !== undefined ? t('errors.TENDER_INSUFFICIENT', { amount: f.money(total) }) : undefined;
        }
        case 'TERMINAL_REFERENCE_REQUIRED':
          return t('errors.TERMINAL_REFERENCE_REQUIRED');
        case 'METHOD_UNAVAILABLE':
          return t('errors.METHOD_UNAVAILABLE');
        case 'EVIDENCE_REQUIRED':
          return t('errors.EVIDENCE_REQUIRED');
        case 'INVALID_TRANSITION':
          return t('errors.INVALID_TRANSITION');
        case 'FULFILLMENT_UNAVAILABLE':
          return ctx.box ? t('errors.FULFILLMENT_UNAVAILABLE_BOX') : t('errors.FULFILLMENT_UNAVAILABLE');
        case 'REASON_REQUIRED':
          return t('errors.REASON_REQUIRED');
        case 'REFUND_AMOUNT_EXCEEDED':
        case 'REFUND_LIMIT_EXCEEDED': {
          const max = num(d.refundableMinor);
          return max !== undefined ? t('errors.REFUND_AMOUNT_EXCEEDED', { amount: f.money(max) }) : undefined;
        }
        case 'REFUND_QUANTITY_EXCEEDED': {
          const q = num(d.refundableQuantity);
          return q !== undefined ? t('errors.REFUND_QUANTITY_EXCEEDED', { count: q }) : undefined;
        }
        case 'PAYMENT_NOT_REFUNDABLE':
          return t('errors.PAYMENT_NOT_REFUNDABLE');
        case 'ORDER_DISPUTED':
          return t('errors.ORDER_DISPUTED');
        case 'RESTOCK_REQUIRES_QUANTITY':
          return t('errors.RESTOCK_REQUIRES_QUANTITY');
        case 'INVALID_REFUND_LINE':
          return t('errors.INVALID_REFUND_LINE');
        case 'CASH_RETURN_UNCONFIRMED':
          return t('errors.CASH_RETURN_UNCONFIRMED');
        case 'RETURNED_AMOUNT_MISMATCH': {
          const a = num(d.amountMinor);
          return a !== undefined ? t('errors.RETURNED_AMOUNT_MISMATCH', { amount: f.money(a) }) : undefined;
        }
        case 'PROVIDER_REFUND':
          return t('errors.PROVIDER_REFUND');
        case 'REFUND_ALREADY_CONFIRMED':
        case 'REFUND_NOT_PENDING':
          return t('errors.REFUND_DONE');
        case 'RECENT_AUTH_REQUIRED':
          return t('errors.RECENT_AUTH_REQUIRED');
        case 'RECEIPT_ALREADY_CLAIMED':
          return t('errors.RECEIPT_ALREADY_CLAIMED');
        case 'RECOVERY_WINDOW_ELAPSED':
          return t('errors.RECOVERY_WINDOW_ELAPSED');
        case 'INVALID_REDEMPTION_TOKEN':
          return t('errors.INVALID_REDEMPTION_TOKEN');
        case 'REWARD_ALREADY_USED':
          return t('errors.REWARD_ALREADY_USED');
        case 'REWARD_REVOKED':
          return t('errors.REWARD_REVOKED');
        case 'REDEMPTION_EXPIRED':
          return t('errors.REDEMPTION_EXPIRED');
        case 'REWARD_EXPIRED':
          return t('errors.REWARD_EXPIRED');
        case 'SELF_VERIFICATION_DENIED':
          return t('errors.SELF_VERIFICATION_DENIED');
        case 'PROOF_ALREADY_USED':
          return t('errors.PROOF_ALREADY_USED');
        case 'QR_EXPIRED':
          return t('errors.QR_EXPIRED');
        case 'VISIT_ALREADY_RECORDED':
          return t('errors.VISIT_ALREADY_RECORDED');
        case 'EXPERIENCE_ALREADY_RECORDED':
          return t('errors.EXPERIENCE_ALREADY_RECORDED');
        case 'BRANCH_CLOSED':
          return t('errors.BRANCH_CLOSED');
        case 'RATE_LIMITED':
          return t('errors.RATE_LIMITED', { seconds: err.retryAfterSeconds ?? 30 });
        default:
          return undefined;
      }
    },
    [t, f],
  );
}

/** A definitive answer (4xx): that intent is over, so the next tap gets a new Idempotency-Key. A network failure or
 *  a 5xx keeps the key, so a retry replays the first request instead of repeating it. */
export function isDefinitive(err: unknown): boolean {
  return isApiError(err) && err.status >= 400 && err.status < 500;
}

/** Inline error for an action: our sentence when we know the code, the shared message otherwise; always the reference. */
export function ActionError({ error, context, onRetry, className }: { error: unknown; context?: ErrorContext; onRetry?: () => void; className?: string }) {
  const text = useActionErrorText();
  if (!error) return null;
  return <ErrorState error={error} title={text(error, context)} onRetry={onRetry} className={className} />;
}
