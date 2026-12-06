import type { Row } from '../../core/database/db';
import { Assurance, PaymentMethod } from '../orders/sale-snapshot';

export type AttemptStatus = 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
export type ActionRequired = 'NONE' | 'HOSTED_PAYMENT' | 'MERCHANT_CONFIRMATION' | 'RECONCILIATION';

/** `payment_attempts.provider` of cash / external-terminal attempts confirmed by authorized staff. */
export const MANUAL_PROVIDER = 'manual';
export const MANUAL_METHODS: readonly PaymentMethod[] = ['CASH', 'EXTERNAL_CARD'];
export const ACTIVE_ATTEMPT_STATUSES: readonly AttemptStatus[] = ['CREATED', 'PENDING'];

/** OpenAPI PaymentAttempt. */
export interface PaymentAttemptDto {
  id: string;
  checkoutId: string;
  method: PaymentMethod;
  status: AttemptStatus;
  amountMinor: number;
  currency: 'AED';
  assurance: Assurance;
  hostedPaymentUrl?: string;
  actionRequired: ActionRequired;
  isSimulated: true;
}

export function isManualAttempt(a: Row): boolean {
  return a.provider === MANUAL_PROVIDER;
}

export function toPaymentAttemptDto(a: Row, opts: { hostedPaymentUrl?: string | null; openCase?: boolean } = {}): PaymentAttemptDto {
  const active = ACTIVE_ATTEMPT_STATUSES.includes(a.status);
  let actionRequired: ActionRequired = 'NONE';
  if (opts.openCase) actionRequired = 'RECONCILIATION';
  else if (active && isManualAttempt(a)) actionRequired = 'MERCHANT_CONFIRMATION';
  else if (active && opts.hostedPaymentUrl) actionRequired = 'HOSTED_PAYMENT';
  const dto: PaymentAttemptDto = {
    id: a.id,
    checkoutId: a.checkout_id,
    method: a.method,
    status: a.status,
    amountMinor: a.amount_minor,
    currency: 'AED',
    assurance: a.assurance,
    actionRequired,
    isSimulated: true,
  };
  if (active && opts.hostedPaymentUrl) dto.hostedPaymentUrl = opts.hostedPaymentUrl;
  return dto;
}

/** OpenAPI ReconciliationCase. Evidence is summarized for operators; raw provider payloads are never returned. */
export interface ReconciliationCaseDto {
  id: string;
  checkoutId: string;
  paymentAttemptId?: string;
  kind: string;
  status: 'OPEN' | 'INVESTIGATING' | 'RESOLVED';
  evidenceSummary: string;
  resolution?: string;
}

export function toReconciliationCaseDto(r: Row): ReconciliationCaseDto {
  const evidence = (r.evidence ?? {}) as Record<string, unknown>;
  const parts = Object.entries(evidence)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}=${String(v)}`);
  const dto: ReconciliationCaseDto = {
    id: r.id,
    checkoutId: r.checkout_id,
    kind: r.kind,
    status: r.status,
    evidenceSummary: (parts.join('; ') || 'No additional evidence recorded').slice(0, 4000),
  };
  if (r.payment_attempt_id) dto.paymentAttemptId = r.payment_attempt_id;
  if (r.resolution) dto.resolution = String(r.resolution).slice(0, 2000);
  return dto;
}
