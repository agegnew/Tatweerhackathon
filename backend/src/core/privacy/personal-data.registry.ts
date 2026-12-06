import { Injectable } from '@nestjs/common';

/** PII-free counters describing what a step changed (stored in privacy_requests.outcome and audit detail). */
export type PrivacyCounts = Record<string, number>;

/** Engineering retention schedule from validated config (placeholders until D-011 closes). */
export interface RetentionPolicy {
  otpDays: number;
  idempotencyDays: number;
  deliveryContactDays: number;
}

/**
 * One feature's share of a data-subject request (BE-036). Features register a contributor in onModuleInit and
 * act only on the tables they own, so core never imports feature code and no feature reaches into another's
 * repository. Every hook runs inside the caller's transaction.
 */
export interface PersonalDataContributor {
  /** Stable section name in the export document and outcome summary, e.g. `orders`. */
  name: string;
  /** Lower runs first. Default 100. Erase hooks that need identities (OTP lookups) run before the account itself is erased. */
  order?: number;
  /**
   * The verified user's own data only: no other person's identifiers, no secrets/hashes, no internal notes.
   * Returning undefined omits the section.
   */
  export?(userId: string): Promise<unknown>;
  /** Open obligations that block deletion (stable codes, e.g. `OPEN_ORDERS`). Empty = no objection. */
  deletionBlockers?(userId: string): Promise<string[]>;
  /** Stage 1, when deletion is accepted: stop marketing/processing and revoke access immediately. */
  restrict?(userId: string): Promise<PrivacyCounts>;
  /** Stage 2, the deletion job: delete or anonymize personal data; keep only what retention requires. */
  erase?(userId: string): Promise<PrivacyCounts>;
  /** Periodic retention sweep for data this feature owns. */
  sweep?(policy: RetentionPolicy): Promise<PrivacyCounts>;
}

@Injectable()
export class PersonalDataRegistry {
  private readonly contributors = new Map<string, PersonalDataContributor>();

  register(contributor: PersonalDataContributor): void {
    if (this.contributors.has(contributor.name)) throw new Error(`Duplicate personal-data contributor ${contributor.name}`);
    this.contributors.set(contributor.name, contributor);
  }

  /** Contributors in execution order (order, then name), so export and erase are deterministic. */
  all(): PersonalDataContributor[] {
    return [...this.contributors.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name));
  }
}

/** Prefixes each counter with the contributor name: { follows: 2 } -> { 'follows.follows': 2 }. */
export function prefixCounts(prefix: string, counts: PrivacyCounts, into: PrivacyCounts): void {
  for (const [k, v] of Object.entries(counts)) if (v) into[`${prefix}.${k}`] = (into[`${prefix}.${k}`] ?? 0) + v;
}
