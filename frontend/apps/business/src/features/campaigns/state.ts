// Participation status × campaign status → what the merchant sees and may do (biz-money §2.1 chips, §2.2 actions).
// A mirror of participations.service.ts for display only: the backend decides every answer.
import type { Tone } from '@liwa/ui';
import type { CampaignStatus, Participation } from '@/features/money';

export type ChipState = 'INVITED' | 'PROPOSED' | 'WAITING' | 'LIVE' | 'PAUSED' | 'DECLINED' | 'WITHDRAWN' | 'ENDED' | 'CANCELLED';

export const CHIP_TONE: Record<ChipState, Tone> = {
  INVITED: 'info',
  PROPOSED: 'pending',
  WAITING: 'info',
  LIVE: 'success',
  PAUSED: 'pending',
  DECLINED: 'ended',
  WITHDRAWN: 'ended',
  ENDED: 'ended',
  CANCELLED: 'ended',
};

/**
 * The version customers are served for this campaign: the value from GET /v1/campaigns/{id} (null = nothing
 * served, 404), or, when that read failed (undefined), the participation's own version for a published/paused one.
 */
export function servedVersionOf(served: number | null | undefined, campaignStatus: CampaignStatus | undefined, p: Pick<Participation, 'campaignVersion'>): number | null {
  if (served !== undefined) return served;
  return campaignStatus === 'PUBLISHED' || campaignStatus === 'PAUSED' || campaignStatus === 'ENDED' ? p.campaignVersion : null;
}

export function chipState(p: Pick<Participation, 'status' | 'campaignVersion'>, campaignStatus: CampaignStatus | undefined, servedVersion: number | null): ChipState {
  if (campaignStatus === 'ENDED') return 'ENDED';
  if (campaignStatus === 'CANCELLED') return 'CANCELLED';
  switch (p.status) {
    case 'INVITED':
      return 'INVITED';
    case 'PROPOSED':
      return 'PROPOSED';
    case 'DECLINED':
      return 'DECLINED';
    case 'WITHDRAWN':
      return 'WITHDRAWN';
    default:
      if (servedVersion === p.campaignVersion) return campaignStatus === 'PAUSED' ? 'PAUSED' : 'LIVE';
      return 'WAITING';
  }
}

export type PrimaryAction = 'accept' | 'acceptNew' | 'update' | 'reduce' | null;
export type SecondaryAction = 'decline' | 'leave' | null;

export function actionsFor(chip: ChipState): { primary: PrimaryAction; secondary: SecondaryAction } {
  switch (chip) {
    case 'INVITED':
      return { primary: 'accept', secondary: 'decline' };
    case 'PROPOSED':
      return { primary: 'acceptNew', secondary: 'decline' };
    case 'WAITING':
      return { primary: 'update', secondary: 'leave' };
    case 'LIVE':
    case 'PAUSED':
      return { primary: 'reduce', secondary: 'leave' };
    default:
      return { primary: null, secondary: null };
  }
}

export type Group = 'needs' | 'yours' | 'past';

export function groupOf(chip: ChipState): Group {
  if (chip === 'INVITED' || chip === 'PROPOSED') return 'needs';
  if (chip === 'WAITING' || chip === 'LIVE' || chip === 'PAUSED') return 'yours';
  return 'past';
}
