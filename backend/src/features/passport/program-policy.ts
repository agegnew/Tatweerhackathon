/**
 * Passport program purchase policy (07-PASSPORT §3, BR-025/BR-028). `passport_programs.policy` uses the demo
 * seed shape (docs/examples/demo-fixtures.json `passportProgram`):
 *
 *   { "purchaseRule": { "minimumNetMerchandiseMinor": 1, "completionRequired": true, "oneStampPerOrder": true,
 *                       "allowedAssurance": ["MERCHANT_CONFIRMED","PROVIDER_VERIFIED","SIMULATED"],
 *                       "taxTreatment": "INCLUDE_TAX" },
 *     "historyExpires": false }
 *
 * Missing or invalid fields fall back to safe defaults: a positive minimum of 1 fil, completion required,
 * one stamp per order, assurance MERCHANT_CONFIRMED + PROVIDER_VERIFIED (simulated payments only when a
 * program explicitly allows them) and tax treated as part of the paid goods amount. A program cannot weaken
 * the shared invariants: completion and one-stamp-per-order are always enforced, and the threshold is never
 * below one fil (zero-value or free transactions never qualify).
 */
export const ASSURANCES = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'] as const;
export type Assurance = (typeof ASSURANCES)[number];

/**
 * How included tax is treated when measuring eligible merchandise (BR-028: the program names the field it uses).
 * INCLUDE_TAX: the paid goods amount after line discounts (`order_lines.paid_minor`).
 * EXCLUDE_TAX: the same amount less its included tax (`order_lines.tax_included_minor`, pro rata after refunds).
 * Shipping/delivery and processing fees are order-level amounts and never count in either mode.
 */
export type TaxTreatment = 'INCLUDE_TAX' | 'EXCLUDE_TAX';

export interface PurchaseRule {
  minimumNetMerchandiseMinor: number;
  completionRequired: true;
  oneStampPerOrder: true;
  allowedAssurance: Assurance[];
  taxTreatment: TaxTreatment;
}

export const DEFAULT_ALLOWED_ASSURANCE: Assurance[] = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED'];
const MAX_MINOR = 9_000_000_000_000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Normalizes a stored purchase rule (program policy or a stamp's frozen rule snapshot). */
export function normalizePurchaseRule(raw: unknown): PurchaseRule {
  const r = isRecord(raw) ? raw : {};
  const min = r.minimumNetMerchandiseMinor;
  const minimum = typeof min === 'number' && Number.isSafeInteger(min) && min >= 1 && min <= MAX_MINOR ? min : 1;
  const allowed = Array.isArray(r.allowedAssurance)
    ? [...new Set(r.allowedAssurance.filter((a): a is Assurance => (ASSURANCES as readonly unknown[]).includes(a)))]
    : [];
  return {
    minimumNetMerchandiseMinor: minimum,
    completionRequired: true,
    oneStampPerOrder: true,
    allowedAssurance: allowed.length ? allowed : [...DEFAULT_ALLOWED_ASSURANCE],
    taxTreatment: r.taxTreatment === 'EXCLUDE_TAX' ? 'EXCLUDE_TAX' : 'INCLUDE_TAX',
  };
}

/** Reads `policy.purchaseRule` from a program row. */
export function purchaseRuleOf(policy: unknown): PurchaseRule {
  return normalizePurchaseRule(isRecord(policy) ? policy.purchaseRule : undefined);
}

/**
 * Terms frozen into `stamps.rule_snapshot` when a purchase stamp is awarded. Refund re-evaluation uses these
 * original terms, never a later (possibly harsher) program definition (07 §3, BR-039).
 */
export interface PurchaseRuleSnapshot {
  programId: string;
  policyVersion: number;
  purchaseRule: PurchaseRule;
  evaluatedNetMerchandiseMinor: number;
  evaluatedAt: string;
  provenance: { eventType: string; eventId: string | null };
  order: { channel: string; assurance: string; completedAt: string | null };
}

export function ruleFromSnapshot(snapshot: unknown): PurchaseRule {
  return normalizePurchaseRule(isRecord(snapshot) ? snapshot.purchaseRule : undefined);
}
