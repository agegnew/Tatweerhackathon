import { describe, expect, it } from 'vitest';
import { checkoutPollMs, defaultMethod, lastAttemptFailed, methodOptions, payView } from './pay-state';
import { paymentWordingKey } from './payment-wording';
import { extractToken } from './secret';
import type { PaymentAttempt } from './types';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_0123-9';
const attempt = (over: Partial<PaymentAttempt>): PaymentAttempt => ({ id: 'a1', method: 'CASH', status: 'CREATED', amountMinor: 2000, ...over });

describe('payView', () => {
  it('follows the checkout status first', () => {
    expect(payView({ status: 'PAID' }, null)).toBe('paid');
    expect(payView({ status: 'CANCELLED' }, null)).toBe('cancelled');
    expect(payView({ status: 'EXPIRED' }, null)).toBe('expired');
    expect(payView({ status: 'OPEN' }, null)).toBe('choose');
  });

  it('picks the pending view from the current attempt only', () => {
    const c = { status: 'PAYMENT_PENDING', paymentAttemptId: 'a1' };
    expect(payView(c, attempt({ actionRequired: 'MERCHANT_CONFIRMATION' }))).toBe('manual');
    expect(payView(c, attempt({ actionRequired: 'MERCHANT_CONFIRMATION' }), { chooseAgain: true })).toBe('choose');
    expect(payView(c, attempt({ method: 'PROVIDER_CARD', status: 'PENDING', actionRequired: 'HOSTED_PAYMENT' }))).toBe('card');
    expect(payView(c, attempt({ actionRequired: 'RECONCILIATION' }))).toBe('reconciliation');
    expect(payView(c, attempt({ actionRequired: 'NONE' }))).toBe('checking');
    // An answer about an older attempt never drives the view.
    expect(payView(c, attempt({ id: 'old', actionRequired: 'MERCHANT_CONFIRMATION' }))).toBe('checking');
    expect(payView(c, null)).toBe('checking');
  });

  it('never offers another payment while a reconciliation runs', () => {
    const c = { status: 'PAYMENT_PENDING', paymentAttemptId: 'a1' };
    expect(payView(c, attempt({ actionRequired: 'RECONCILIATION' }), { chooseAgain: true })).toBe('reconciliation');
  });

  it('flags a failed last attempt only while the sale is open again', () => {
    expect(lastAttemptFailed({ status: 'OPEN', paymentAttemptId: 'a1' }, attempt({ status: 'FAILED' }))).toBe(true);
    expect(lastAttemptFailed({ status: 'OPEN', paymentAttemptId: 'a1' }, attempt({ status: 'CANCELLED' }))).toBe(false);
    expect(lastAttemptFailed({ status: 'PAID', paymentAttemptId: 'a1' }, attempt({ status: 'FAILED' }))).toBe(false);
  });
});

describe('methodOptions', () => {
  const all = ['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'DEMO_WALLET'];

  it('orders the allowed methods and puts a funded wallet first', () => {
    const opts = methodOptions(all, 5500, { usable: true, balanceMinor: 98000 });
    expect(opts.map((o) => o.method)).toEqual(['DEMO_WALLET', 'PROVIDER_CARD', 'CASH', 'EXTERNAL_CARD']);
    expect(defaultMethod(opts)).toBe('DEMO_WALLET');
  });

  it('keeps a wallet without enough test money visible but disabled', () => {
    const opts = methodOptions(all, 5500, { usable: true, balanceMinor: 1000 });
    expect(opts[0]).toEqual({ method: 'DEMO_WALLET', disabled: true });
    expect(defaultMethod(opts)).toBe('PROVIDER_CARD');
  });

  it('hides the wallet for guests and methods the sale does not allow', () => {
    const opts = methodOptions(['CASH', 'DEMO_WALLET'], 5500, { usable: false });
    expect(opts.map((o) => o.method)).toEqual(['CASH']);
    expect(methodOptions([], 100, { usable: true, balanceMinor: 1 })).toEqual([]);
    expect(defaultMethod([])).toBeNull();
  });
});

describe('checkoutPollMs', () => {
  it('polls fast while a result is expected and slowly otherwise', () => {
    expect(checkoutPollMs('manual', 5000)).toBe(1500);
    expect(checkoutPollMs('manual', 60_000)).toBe(4000);
    expect(checkoutPollMs('checking', 0)).toBe(1500);
    expect(checkoutPollMs('choose', 0)).toBe(10_000);
    expect(checkoutPollMs('reconciliation', 0)).toBe(10_000);
  });
});

describe('paymentWordingKey', () => {
  it('says how sure the payment is, never more', () => {
    expect(paymentWordingKey('SIMULATED', 'DEMO_WALLET')).toBe('SIMULATED_DEMO_WALLET');
    expect(paymentWordingKey('SIMULATED', 'PROVIDER_CARD')).toBe('SIMULATED_CARD');
    expect(paymentWordingKey('SIMULATED', undefined)).toBe('SIMULATED');
    expect(paymentWordingKey('MERCHANT_CONFIRMED', 'CASH')).toBe('MERCHANT_CONFIRMED_CASH');
    expect(paymentWordingKey('MERCHANT_CONFIRMED', 'EXTERNAL_CARD')).toBe('MERCHANT_CONFIRMED_EXTERNAL_CARD');
    expect(paymentWordingKey('MERCHANT_CONFIRMED', undefined)).toBe('MERCHANT_CONFIRMED');
    expect(paymentWordingKey('PROVIDER_VERIFIED', 'PROVIDER_CARD')).toBe('PROVIDER_VERIFIED');
    expect(paymentWordingKey(undefined, 'CASH')).toBe('other');
  });
});

describe('extractToken', () => {
  it('reads a pasted link, a fragment or a bare token', () => {
    expect(extractToken(`https://liwa.example/pay#${TOKEN}`)).toBe(TOKEN);
    expect(extractToken(`  #${TOKEN} `)).toBe(TOKEN);
    expect(extractToken(TOKEN)).toBe(TOKEN);
    expect(extractToken(`https://liwa.example/claim#${TOKEN}`)).toBe(TOKEN);
  });

  it('rejects anything that is not a token', () => {
    expect(extractToken('')).toBeNull();
    expect(extractToken('https://liwa.example/pay')).toBeNull();
    expect(extractToken('short')).toBeNull();
    expect(extractToken('has spaces in it and more text')).toBeNull();
    expect(extractToken('#%E0%A4%A')).toBeNull();
  });
});
