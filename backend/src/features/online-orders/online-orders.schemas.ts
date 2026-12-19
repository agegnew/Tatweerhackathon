import { z } from 'zod';
import type { CheckoutDto } from '../airpay/checkout.types';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PHONE = /^\+?[0-9][0-9 ()-]{5,28}$/;

/**
 * OpenAPI OrderIntentInput (prepareOnlineOrder). Strict: client prices, totals, fees or discounts are unknown fields
 * and rejected (BR-005). Delivery needs a destination and a contact phone; pickup must not carry an address (data
 * minimization — the merchant receives only what the chosen fulfillment needs).
 */
export const OrderIntentInputSchema = z
  .strictObject({
    businessId: z.uuid(),
    branchId: z.uuid(),
    lines: z
      .array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
      .min(1)
      .max(50),
    offerId: z.uuid().optional(),
    rewardGrantId: z.uuid().optional(),
    fulfillment: z.strictObject({
      mode: z.enum(['PICKUP', 'MERCHANT_DELIVERY']),
      address: z
        .string()
        .trim()
        .max(2000)
        .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed')
        .optional(),
      contactPhone: z.string().trim().max(30).regex(PHONE, 'Enter a phone number').optional(),
    }),
    acceptedQuoteId: z.uuid().optional(),
  })
  .superRefine((v, ctx) => {
    const f = v.fulfillment;
    if (!f) return;
    if (f.mode === 'MERCHANT_DELIVERY') {
      if (!f.address || f.address.length < 5) ctx.addIssue({ code: 'custom', path: ['fulfillment', 'address'], message: 'Delivery needs a destination address' });
      if (!f.contactPhone) ctx.addIssue({ code: 'custom', path: ['fulfillment', 'contactPhone'], message: 'Delivery needs a contact phone' });
    } else if (f.address) {
      ctx.addIssue({ code: 'custom', path: ['fulfillment', 'address'], message: 'Pickup orders do not take an address' });
    }
  });
export type OrderIntentInput = z.infer<typeof OrderIntentInputSchema>;

/** What a branch offers online: at least one way to get the order, and a flat delivery fee of at most AED 1,000. */
export const FulfillmentOptionsSchema = z
  .strictObject({ pickup: z.boolean(), delivery: z.boolean(), deliveryFeeMinor: z.number().int().min(0).max(100_000) })
  .refine((v) => v.pickup || v.delivery, { message: 'Choose pickup, delivery or both', path: ['pickup'] });
export type FulfillmentOptions = z.infer<typeof FulfillmentOptionsSchema>;

/** OpenAPI OrderIntent: a payable checkout and its quote — never an unpaid merchant order. */
export interface OrderIntentDto {
  checkout: CheckoutDto;
  quoteId: string;
  paymentRequired: true;
}
