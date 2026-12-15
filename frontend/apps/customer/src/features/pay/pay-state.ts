// Pure rules for /pay/[checkoutId] (cust-pay §2.2): which view the server state means, which methods to offer, and how
// fast to poll. Every view is derived from the last server answer, never from what the page assumed.
import type { Checkout, PaymentAttempt, PaymentMethod } from './types';

export type PayView = 'choose' | 'card' | 'manual' | 'reconciliation' | 'checking' | 'paid' | 'cancelled' | 'expired';

export interface ViewOptions {
  /** The customer pressed Approve or Decline and the result is not in yet. */
  settling?: boolean;
  /** The customer chose "Pay another way" while a cash/card-machine attempt waits. */
  chooseAgain?: boolean;
}

/** The latest attempt, only if it belongs to the checkout's current `paymentAttemptId`. */
export function currentAttempt(checkout: Pick<Checkout, 'paymentAttemptId'>, attempt: PaymentAttempt | null | undefined): PaymentAttempt | null {
  return attempt && checkout.paymentAttemptId && attempt.id === checkout.paymentAttemptId ? attempt : null;
}

export function payView(checkout: Pick<Checkout, 'status' | 'paymentAttemptId'>, attempt: PaymentAttempt | null | undefined, opts: ViewOptions = {}): PayView {
  switch (checkout.status) {
    case 'PAID':
      return 'paid';
    case 'CANCELLED':
      return 'cancelled';
    case 'EXPIRED':
      return 'expired';
    case 'OPEN':
      return 'choose';
    case 'PAYMENT_PENDING': {
      const a = currentAttempt(checkout, attempt);
      if (!a) return 'checking';
      if (a.actionRequired === 'RECONCILIATION') return 'reconciliation';
      if (opts.settling) return 'checking';
      if (a.actionRequired === 'HOSTED_PAYMENT') return 'card';
      if (a.actionRequired === 'MERCHANT_CONFIRMATION') return opts.chooseAgain ? 'choose' : 'manual';
      return 'checking';
    }
    default:
      return 'checking';
  }
}

/** "Your last payment didn't go through": back to OPEN and the latest attempt failed. */
export function lastAttemptFailed(checkout: Pick<Checkout, 'status' | 'paymentAttemptId'>, attempt: PaymentAttempt | null | undefined): boolean {
  const a = currentAttempt(checkout, attempt);
  return checkout.status === 'OPEN' && a?.status === 'FAILED';
}

export const METHOD_ORDER: readonly PaymentMethod[] = ['DEMO_WALLET', 'PROVIDER_CARD', 'APPLE_PAY', 'GOOGLE_PAY', 'CASH', 'EXTERNAL_CARD'];

export interface MethodOption {
  method: PaymentMethod;
  /** Visible but not selectable (wallet balance too low). */
  disabled: boolean;
}

export interface WalletInfo {
  /** The wallet can pay this checkout: signed in, bound as a user, and GET /me/demo-wallet answered 200. */
  usable: boolean;
  balanceMinor?: number;
}

/** Options built only from `allowedMethods`, in the spec's order. The wallet shows only when it can really be used. */
export function methodOptions(allowed: readonly string[], totalMinor: number, wallet: WalletInfo): MethodOption[] {
  const out: MethodOption[] = [];
  for (const method of METHOD_ORDER) {
    if (!allowed.includes(method)) continue;
    if (method === 'DEMO_WALLET') {
      if (!wallet.usable) continue;
      out.push({ method, disabled: (wallet.balanceMinor ?? 0) < totalMinor });
      continue;
    }
    out.push({ method, disabled: false });
  }
  return out;
}

/** The preselected option: the first one that can be used (the wallet when it has enough test money). */
export function defaultMethod(options: readonly MethodOption[]): PaymentMethod | null {
  return options.find((o) => !o.disabled)?.method ?? null;
}

/**
 * Poll delay for the checkout: quick while a result is expected (1.5 s for the first 30 s, then 4 s), slow while the
 * customer is choosing or a reconciliation runs (10 s). Terminal states stop the poll elsewhere.
 */
export function checkoutPollMs(view: PayView, elapsedMs: number): number {
  if (view === 'choose' || view === 'reconciliation' || view === 'card') return 10_000;
  return elapsedMs < 30_000 ? 1500 : 4000;
}

export const CHECKOUT_DONE = new Set(['PAID', 'CANCELLED', 'EXPIRED']);
