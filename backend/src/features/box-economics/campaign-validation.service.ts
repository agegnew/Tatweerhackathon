import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db } from '../../core/database/db';
import { Actor, requireUserId } from '../../core/security/actor';
import { CampaignEconomicsService } from '../campaigns/campaign-economics.service';
import { AccessService } from '../memberships/access.service';
import { EconomicsProofDto } from './box-economics.schemas';
import { proveCampaignEconomics } from './box-economics';

/**
 * validateCampaignEconomics (BE-030, 08 §5, BR-035): proves that EVERY allowed basket in EVERY box up to the cap of
 * the campaign's LATEST version is funded, and records the result through the BE-029 seam
 * (`CampaignEconomicsService.recordEconomicsValidation`), which is what publication checks.
 *
 *  - Region-scoped: `region.campaigns.manage` (non-members 404, missing permission 403); another region's campaign
 *    is 404.
 *  - Inputs and their hash come from `economicsInputs`; the record re-hashes them under the campaign lock, so a proof
 *    of terms that changed meanwhile is refused (409 ECONOMICS_INPUTS_CHANGED). Any later change of price, rules,
 *    plan, cost policy, accepted products/payouts/allocations or funding makes the proof stale automatically.
 *  - `cost_upper_bound_minor` = exact worst payout + per-box cost bounds. `validated_at` is set only for a passing
 *    proof. Nothing is recorded when no bound exists (incomplete terms, another kind, no allowed box).
 *  - The proof and its audit event commit together.
 */
@Injectable()
export class CampaignValidationService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly economics: CampaignEconomicsService,
    private readonly audit: AuditService,
  ) {}

  async validate(actor: Actor, regionId: string, campaignId: string): Promise<EconomicsProofDto> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    return this.db.transaction(async () => {
      const { campaignVersionId, version } = await this.economics.latestVersion(regionId, campaignId);
      const { inputs, inputHash } = await this.economics.economicsInputs(campaignVersionId);
      const proof = proveCampaignEconomics(inputs);
      if (proof.costUpperBoundMinor !== null) {
        await this.economics.recordEconomicsValidation(campaignVersionId, { inputHash, costUpperBoundMinor: proof.costUpperBoundMinor, valid: proof.valid });
      }
      await this.audit.record({
        action: 'campaign.economics_validated',
        resourceType: 'campaign',
        resourceId: inputs.campaignId,
        actorUserId: userId,
        regionId,
        detail: {
          version,
          valid: proof.valid,
          recorded: proof.costUpperBoundMinor !== null,
          costUpperBoundMinor: proof.costUpperBoundMinor,
          maximumMerchantPayoutMinor: proof.maximumMerchantPayoutMinor,
          otherCostsUpperBoundMinor: proof.otherCostsUpperBoundMinor,
          guaranteedRevenueMinor: proof.guaranteedRevenueMinor,
          committedFundingMinor: proof.committedFundingMinor,
          safeBoxCap: proof.safeBoxCap,
          worstBasket: proof.worstBasket,
          inputHash,
        },
      });
      return {
        valid: proof.valid,
        campaignVersion: version,
        maximumMerchantPayoutMinor: proof.maximumMerchantPayoutMinor,
        otherCostsUpperBoundMinor: proof.otherCostsUpperBoundMinor,
        committedFundingMinor: proof.committedFundingMinor,
        guaranteedRevenueMinor: proof.guaranteedRevenueMinor,
        safeBoxCap: proof.safeBoxCap,
        inputHash,
        issues: proof.issues,
      };
    });
  }
}
