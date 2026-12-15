import { z } from 'zod';
import type { PayoutLine, ReconciliationIssue, SettlementStatus } from './settlement-math';

export const SETTLEMENT_TERMS_SCHEMA = 'liwa.settlement.terms/1';

/**
 * `settlement_allocations.terms_snapshot`: everything the payable was derived from, frozen at insert (the database
 * rejects later changes). Simulated accounting explanation only (08 §9, D-003/D-006): no money moves.
 */
export interface SettlementTermsSnapshot {
  schema: typeof SETTLEMENT_TERMS_SCHEMA;
  isSimulated: true;
  campaign: { campaignId: string; campaignVersionId: string; version: number; termsHash: string | null };
  /** The merchant's acceptance of the exact version (BR-034). */
  acceptance: { participationId: string; termsHash: string | null; acceptedAt: string | null } | null;
  orderGroup: {
    id: string;
    reference: string;
    /** Box money paid by the buyer, frozen on the order group. */
    merchandiseMinor: number;
    deliveryMinor: number;
    feeMinor: number;
    /** Sponsor contribution consumed by this box, per funding commitment (sum = subsidyMinor). */
    subsidyMinor: number;
    sponsorContributions: Array<{ campaignFundingId: string; funderName: string; commitmentReference: string; amountMinor: number; isSimulated: boolean }>;
    /** Agreed payouts of every child of the box. */
    payoutTotalMinor: number;
    fundingShortfallAtPaymentMinor: number;
  };
  lines: Array<PayoutLine & { campaignProductId: string | null }>;
  /** Sum of the agreed line payouts. */
  payoutMinor: number;
  feeMinor: number;
  feePolicy: string;
  refundPolicy: string;
  reconciliation: { issues: ReconciliationIssue[] };
}

/** OpenAPI Settlement (additionalProperties: false). */
export interface SettlementDto {
  id: string;
  businessId: string;
  orderId: string;
  amountMinor: number;
  adjustmentMinor: number;
  status: SettlementStatus;
  isSimulated: true;
  /** Display fields (read-only joins): the business's public name and the child order / box references. */
  businessName: { en: string; ar?: string };
  orderReference: string;
  orderGroupReference: string;
}

/** listMerchantSettlements / listRegionSettlements query (contract: cursor ≤ 200 chars, limit 1–100). */
export const SettlementListQuerySchema = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type SettlementListQuery = z.infer<typeof SettlementListQuerySchema>;
