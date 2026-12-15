// One status vocabulary for every enum in the API (design §2.5). Text + shape + colour: shape alone tells the tones
// apart, so pending can never look like success and reversed never looks like paid. The labels live in @liwa/i18n
// (`status.<Family>.<VALUE>`); this file only says which tone a value gets. Area specs may change wording, not tones.
import type { StatusEnum } from '@liwa/i18n';

export type Tone = 'neutral' | 'success' | 'pending' | 'info' | 'danger' | 'ended' | 'simulated';

export const TONES: Record<StatusEnum, Readonly<Record<string, Tone>>> = {
  Business: { DRAFT: 'neutral', PENDING_REVIEW: 'pending', VERIFIED: 'success', REJECTED: 'danger', SUSPENDED: 'danger', ARCHIVED: 'ended' },
  Verification: { SUBMITTED: 'pending', APPROVED: 'success', REJECTED: 'danger', NEEDS_INFORMATION: 'pending' },
  Order: { CONFIRMED: 'info', PREPARING: 'pending', READY: 'success', SHIPPED: 'info', COMPLETED: 'success', CANCELLED: 'ended' },
  OrderFinancial: { PAID: 'success', REFUND_PENDING: 'pending', PARTIALLY_REFUNDED: 'neutral', REFUNDED: 'neutral', DISPUTED: 'danger' },
  Checkout: { DRAFT: 'neutral', OPEN: 'info', PAYMENT_PENDING: 'pending', PAID: 'success', CANCELLED: 'ended', EXPIRED: 'ended' },
  PaymentAttempt: {
    CREATED: 'pending',
    PENDING: 'pending',
    SUCCEEDED: 'success',
    FAILED: 'danger',
    CANCELLED: 'ended',
    REFUND_PENDING: 'pending',
    PARTIALLY_REFUNDED: 'neutral',
    REFUNDED: 'neutral',
  },
  Assurance: { MERCHANT_CONFIRMED: 'neutral', PROVIDER_VERIFIED: 'success', SIMULATED: 'simulated', RECORDED: 'neutral', ALL: 'neutral' },
  StampStatus: {
    AWARDED: 'success',
    PENDING_PAYMENT: 'pending',
    PENDING_FULFILLMENT: 'pending',
    PENDING_SYNC: 'pending',
    UNCLAIMED: 'neutral',
    INELIGIBLE: 'ended',
    REVERSED: 'danger',
  },
  Stamp: { ACTIVE: 'success', REVERSED: 'danger' },
  Refund: { REQUESTED: 'pending', PENDING: 'pending', SUCCEEDED: 'success', FAILED: 'danger', CANCELLED: 'ended' },
  Product: { DRAFT: 'neutral', ACTIVE: 'success', ARCHIVED: 'ended' },
  Content: {
    DRAFT: 'neutral',
    PUBLISHED: 'success',
    ACTIVE: 'success',
    PAUSED: 'pending',
    HIDDEN: 'danger',
    EXPIRED: 'ended',
    ENDED: 'ended',
    CANCELLED: 'ended',
    ARCHIVED: 'ended',
    SCHEDULED: 'info',
  },
  Campaign: {
    DRAFT: 'neutral',
    INVITING: 'info',
    READY: 'info',
    PUBLISHED: 'success',
    PAUSED: 'pending',
    ENDED: 'ended',
    CANCELLED: 'ended',
    ARCHIVED: 'ended',
  },
  Participation: { INVITED: 'info', PROPOSED: 'pending', ACCEPTED: 'success', DECLINED: 'ended', WITHDRAWN: 'ended' },
  RewardGrant: { AVAILABLE: 'success', RESERVED: 'pending', REDEEMED: 'neutral', EXPIRED: 'ended', REVOKED: 'danger' },
  Redemption: { RESERVED: 'pending', CONFIRMED: 'success', RELEASED: 'ended', EXPIRED: 'ended', REVERSED: 'danger' },
  Checkin: { PENDING_CONFIRMATION: 'pending', CONFIRMED: 'success', REJECTED: 'danger' },
  Settlement: { PENDING: 'pending', ELIGIBLE: 'info', SIMULATED_PAID: 'success', HELD: 'danger', REVERSED: 'danger' },
  Newsletter: { DRAFT: 'neutral', SCHEDULED: 'info', SENDING: 'pending', SENT: 'success', CANCELLED: 'ended' },
  ModerationReport: { OPEN: 'pending', REVIEWED: 'info', ACTIONED: 'success', DISMISSED: 'ended', APPEALED: 'pending' },
  MediaAsset: { PENDING_UPLOAD: 'neutral', PROCESSING: 'pending', APPROVED: 'success', REJECTED: 'danger', QUARANTINED: 'danger' },
  Invitation: { PENDING: 'pending', ACCEPTED: 'success', EXPIRED: 'ended', REVOKED: 'ended' },
  Fulfillment: {
    PENDING: 'neutral',
    PREPARING: 'pending',
    READY: 'success',
    SHIPPED: 'info',
    DELIVERED: 'success',
    COMPLETED: 'success',
    FAILED: 'danger',
    RETURNED: 'neutral',
    CANCELLED: 'ended',
  },
  SupportCase: { OPEN: 'pending', IN_PROGRESS: 'info', WAITING: 'pending', RESOLVED: 'success', CLOSED: 'ended' },
  Reconciliation: { OPEN: 'pending', INVESTIGATING: 'info', RESOLVED: 'success' },
  PrivacyRequest: { REQUESTED: 'pending', VERIFYING: 'pending', PROCESSING: 'pending', COMPLETED: 'success', REJECTED: 'danger' },
};

/** Tone for an enum value; unknown values are neutral (never shown as success). */
export function statusTone(family: StatusEnum, value: string | null | undefined): Tone {
  return (value && TONES[family][value]) || 'neutral';
}
