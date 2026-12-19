// The delivery fee as typed text and as integer fils (never parseFloat). 0 means free delivery.
export interface FulfillmentOptions {
  pickup: boolean;
  delivery: boolean;
  deliveryFeeMinor: number;
}

/** The server's limit: AED 1,000. */
export const FEE_MAX_MINOR = 100_000;

/** "25", "25.50", "٢٥", "" (free) → fils; null when it is not an amount from 0 to 1,000. */
export function parseFee(raw: string): number | null {
  const s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '');
  if (s === '') return 0;
  const m = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return minor <= FEE_MAX_MINOR ? minor : null;
}

/** 2500 → "25", 2550 → "25.50" (for the field's value). */
export function feeInput(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}
