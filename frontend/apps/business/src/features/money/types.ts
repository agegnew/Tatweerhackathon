// Contract types of the biz-money area, plus the planned backend additions (_backend-additions.md B5, B12) as
// OPTIONAL fields: read them defensively, every screen works without them.
import type { Order, Participation, ParticipationDetail, PublicCampaign, Settlement } from '@liwa/api-client';

export type ParticipationStatus = Participation['status'];
export type CampaignStatus = PublicCampaign['status'];
export type SettlementStatus = Settlement['status'];
export type ParticipationProduct = Participation['products'][number];
export type BoxRules = NonNullable<PublicCampaign['rules']>;
export type FulfillmentPlan = NonNullable<PublicCampaign['fulfillmentPlan']>;

/** B12: list items may carry a campaign summary (not live yet). */
export interface ParticipationListItem extends Participation {
  campaign?: {
    name?: { en: string; ar?: string };
    kind?: PublicCampaign['kind'];
    status?: CampaignStatus;
    startsAt?: string;
    endsAt?: string;
  } | null;
}

export type { Order, Participation, ParticipationDetail, PublicCampaign, Settlement };

/**
 * The merchant view of an order. The contract has more than the generated client (regenerate pending): the selling
 * location, B5's frozen campaign link and payout of a BOX child, and what is still refundable. All optional here so
 * an older API keeps working.
 */
export type MerchantOrderLine = Order['lines'][number] & { refundableMinor?: number };
export type MerchantOrder = Omit<Order, 'lines'> & {
  lines: MerchantOrderLine[];
  branchId?: string;
  box?: { campaignId?: string; payoutMinor?: number } | null;
  refundableMinor?: number;
};

export const OPEN_CAMPAIGN = (s: CampaignStatus | undefined) => s !== 'ENDED' && s !== 'CANCELLED';
export const NEEDS_ANSWER = (s: ParticipationStatus) => s === 'INVITED' || s === 'PROPOSED';
