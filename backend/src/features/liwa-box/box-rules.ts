/** The published box rules assertBoxRules re-checks on a quote snapshot (subset of the campaign BoxRules). */
export interface BoxRuleLimits {
  itemCount: number;
  minimumDistinctBusinesses: number;
  maximumDistinctBusinesses: number;
  maximumPerSku: number;
}

export interface BoxRuleLine {
  campaignProductId: string;
  variantId: string;
  businessId: string;
  quantity: number;
}

/**
 * Exact item count, per-SKU cap and distinct-shop bounds of a box selection (defense in depth over BE-030).
 * The SKU is the variant: one variant offered by several campaign products (e.g. from two branches) is capped on
 * its total quantity, like BE-030's `MAXIMUM_PER_SKU {variantId, selected, maximum}`. Issues are in a stable order.
 */
export function boxRuleIssues(lines: readonly BoxRuleLine[], rules: BoxRuleLimits): Array<Record<string, unknown>> {
  const issues: Array<Record<string, unknown>> = [];
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  if (count !== rules.itemCount) issues.push({ field: 'items', code: 'ITEM_COUNT', selected: count, required: rules.itemCount });
  const shops = new Set(lines.map((l) => l.businessId)).size;
  if (shops < rules.minimumDistinctBusinesses || shops > rules.maximumDistinctBusinesses) {
    issues.push({
      field: 'items',
      code: 'DISTINCT_BUSINESSES',
      selected: shops,
      minimum: rules.minimumDistinctBusinesses,
      maximum: rules.maximumDistinctBusinesses,
    });
  }
  const perVariant = new Map<string, number>();
  for (const l of lines) perVariant.set(l.variantId, (perVariant.get(l.variantId) ?? 0) + l.quantity);
  for (const [variantId, selected] of [...perVariant].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (selected > rules.maximumPerSku) issues.push({ field: 'items', code: 'MAXIMUM_PER_SKU', variantId, selected, maximum: rules.maximumPerSku });
  }
  return issues;
}
