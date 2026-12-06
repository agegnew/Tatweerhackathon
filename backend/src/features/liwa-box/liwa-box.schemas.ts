import { z } from 'zod';
import type { CheckoutDto } from '../airpay/checkout.types';
import type { FulfillmentViewDto, OrderDto } from '../orders/orders.types';
import type { MoneySummary } from '../orders/sale-snapshot';
import { BOX_FULFILLMENT_MODES } from './box-quote.contract';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PHONE = /^\+?[0-9][0-9 ()-]{5,28}$/;

/**
 * OpenAPI BoxSelection for prepareBoxOrder. Strict: client prices, payouts or totals are unknown fields (BR-005).
 * `acceptedQuoteId` is required here (the operation reserves an accepted quote). Consolidated delivery and split
 * shipping need a destination and a contact phone; hub pickup takes no address (data minimization).
 */
export const BoxOrderInputSchema = z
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
    acceptedQuoteId: z.uuid({ message: 'Accept a box quote first (acceptedQuoteId)' }),
  })
  .superRefine((v, ctx) => {
    const ids = v.items.map((i) => i.campaignProductId.toLowerCase());
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'List each campaign product once with its quantity' });
    }
    if (v.fulfillmentMode === 'HUB_PICKUP') {
      if (v.address) ctx.addIssue({ code: 'custom', path: ['address'], message: 'Hub pickup boxes do not take an address' });
    } else {
      if (!v.address || v.address.length < 5) ctx.addIssue({ code: 'custom', path: ['address'], message: 'Delivery needs a destination address' });
      if (!v.contactPhone) ctx.addIssue({ code: 'custom', path: ['contactPhone'], message: 'Delivery needs a contact phone' });
    }
  });
export type BoxOrderInput = z.infer<typeof BoxOrderInputSchema>;

/** OpenAPI FulfillmentInput (advanceBoxFulfillment). */
export const BoxFulfillmentInputSchema = z.strictObject({
  toStatus: z.enum(['PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED']),
  carrierReference: z.string().max(200).optional(),
  pickupToken: z.string().max(256).optional(),
  evidence: z.string().max(1000).optional(),
  reason: z.string().max(1000).optional(),
});
export type BoxFulfillmentInput = z.infer<typeof BoxFulfillmentInputSchema>;

export const OrderGroupListQuerySchema = z.strictObject({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type OrderGroupListQuery = z.infer<typeof OrderGroupListQuerySchema>;

/** OpenAPI OrderIntent. */
export interface BoxOrderIntentDto {
  checkout: CheckoutDto;
  quoteId: string;
  paymentRequired: true;
}

/** OpenAPI OrderGroup: the paid box parent with its merchant child orders. */
export interface OrderGroupDto {
  id: string;
  reference: string;
  campaignId: string;
  orders: OrderDto[];
  money: MoneySummary;
  fulfillment: FulfillmentViewDto;
  isSimulated: true;
}
