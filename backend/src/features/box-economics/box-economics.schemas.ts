import { z } from 'zod';
import { BOX_FULFILLMENT_MODES } from '../liwa-box/box-quote.contract';
import type { MoneySummary, PricedLineDto } from '../orders/sale-snapshot';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PHONE = /^\+?[0-9][0-9 ()-]{5,28}$/;

/**
 * OpenAPI BoxSelection for quoteBox. Strict: client prices, payouts or totals are unknown fields (BR-005). Each campaign
 * product is listed once with its quantity. The quote never stores a destination: `address` / `contactPhone` are
 * checked with the prepareBoxOrder rules when sent (hub pickup takes no address) and otherwise ignored, so a customer
 * can price a box before entering delivery details. `acceptedQuoteId` re-quotes an earlier quote of the same payer
 * and reports what changed in `issues`.
 */
export const BoxQuoteInputSchema = z
  .strictObject({
    campaignVersion: z.number().int().min(1).max(1_000_000),
    items: z
      .array(z.strictObject({ campaignProductId: z.uuid(), quantity: z.number().int().min(1).max(50) }))
      .min(1)
      .max(50),
    fulfillmentMode: z.enum(BOX_FULFILLMENT_MODES),
    address: z
      .string()
      .trim()
      .max(2000)
      .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed')
      .optional(),
    contactPhone: z.string().trim().max(30).regex(PHONE, 'Enter a phone number').optional(),
    acceptedQuoteId: z.uuid().optional(),
  })
  .superRefine((v, ctx) => {
    const ids = v.items.map((i) => i.campaignProductId.toLowerCase());
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'List each campaign product once with its quantity' });
    }
    if (v.fulfillmentMode === 'HUB_PICKUP' && v.address) {
      ctx.addIssue({ code: 'custom', path: ['address'], message: 'Hub pickup boxes do not take an address' });
    }
  });
export type BoxQuoteInput = z.infer<typeof BoxQuoteInputSchema>;

/** validateCampaignEconomics has no request body; anything sent is rejected rather than silently ignored. */
export const EmptyBodySchema = z.strictObject({});

/** OpenAPI BoxQuote. `valid` is always true on 200: an invalid selection is a 422 with the broken rules. */
export interface BoxQuoteDto {
  quoteId: string;
  campaignId: string;
  campaignVersion: number;
  lines: PricedLineDto[];
  money: MoneySummary;
  selectedCount: number;
  requiredCount: number;
  valid: true;
  issues: string[];
  expiresAt: string;
}

/**
 * OpenAPI EconomicsProof. `valid` renders as `const: true` in the contract (shared YAML-anchor defect, like the other
 * booleans listed in BACKEND-PROGRESS §4); a failing proof returns `valid: false` with its issues.
 */
export interface EconomicsProofDto {
  valid: boolean;
  campaignVersion: number;
  maximumMerchantPayoutMinor: number;
  otherCostsUpperBoundMinor: number;
  committedFundingMinor: number;
  guaranteedRevenueMinor: number;
  safeBoxCap: number;
  inputHash: string;
  issues: string[];
}
