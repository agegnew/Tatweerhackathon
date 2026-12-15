// @liwa/test-utils: small typed fixtures for unit tests (Vitest), built from real local API responses (14 Dec 2026,
// demo data). Integration runs use the real API with demo data, never these. Factories take overrides so a test
// states only what matters to it: `orderFixture({ stampStatus: 'REVERSED' })`.
import { ApiError, type AccessContext, type Business, type Checkout, type Membership, type Order, type PricedLine } from '@liwa/api-client';

export const DEMO = {
  regionId: '00000000-0000-4000-8000-000000000001',
  passportProgramId: '00000000-0000-4000-8000-000000000002',
  visitorId: '00000000-0000-4000-8000-000000000010',
  palmPantryId: '00000000-0000-4000-8000-000000000100',
  duneCraftsId: '00000000-0000-4000-8000-000000000101',
  palmPantryBranchId: '00000000-0000-4000-8000-000000000200',
  datesPackVariantId: '00000000-0000-4000-8000-000000000400',
  honeyJarVariantId: '00000000-0000-4000-8000-000000000401',
} as const;

let seq = 0;
/** Deterministic UUID-shaped ids for fixtures ("…-0000-4000-8000-00000000f001", "…f002", …). */
export function fixtureId(): string {
  seq += 1;
  return `00000000-0000-4000-8000-${(0xf000 + seq).toString(16).padStart(12, '0')}`;
}

export function businessFixture(overrides: Partial<Business> = {}): Business {
  return {
    id: DEMO.palmPantryId,
    regionId: DEMO.regionId,
    slug: 'demo-palm-pantry',
    name: { en: 'Demo Palm Pantry', ar: 'مخزن النخلة التجريبي' },
    category: 'DATES_AND_HONEY',
    status: 'VERIFIED',
    version: 2,
    publicContact: {},
    ratingAverage: 4,
    ratingCount: 1,
    description: { en: 'A demonstration pantry stall.', ar: 'ركن تجريبي.' },
    isDemo: true,
    ...overrides,
  } as Business;
}

export function lineFixture(overrides: Partial<PricedLine> = {}): PricedLine {
  const quantity = overrides.quantity ?? 1;
  const unitPriceMinor = overrides.unitPriceMinor ?? 2000;
  return {
    id: fixtureId(),
    businessId: DEMO.palmPantryId,
    variantId: DEMO.datesPackVariantId,
    name: 'Demo Dates pack — Dates pack',
    quantity,
    unitPriceMinor,
    discountMinor: 0,
    paidAllocationMinor: quantity * unitPriceMinor,
    taxIncludedMinor: 0,
    ...overrides,
  };
}

function money(lines: PricedLine[]) {
  const subtotalMinor = lines.reduce((s, l) => s + l.quantity * l.unitPriceMinor, 0);
  const discountMinor = lines.reduce((s, l) => s + l.discountMinor, 0);
  return { currency: 'AED' as const, subtotalMinor, discountMinor, deliveryMinor: 0, feeMinor: 0, taxIncludedMinor: 0, totalMinor: subtotalMinor - discountMinor };
}

/** A stall checkout in a given state (real sample: Dates pack + Honey jar = AED 55.00). */
export function checkoutFixture(status: Checkout['status'] = 'OPEN', overrides: Partial<Checkout> = {}): Checkout {
  const lines = overrides.lines ?? [
    lineFixture({ variantId: DEMO.datesPackVariantId, name: 'Demo Dates pack — Dates pack', unitPriceMinor: 2000 }),
    lineFixture({ variantId: DEMO.honeyJarVariantId, name: 'Demo Honey jar — Honey jar', unitPriceMinor: 3500 }),
  ];
  const paid = status === 'PAID';
  return {
    id: fixtureId(),
    businessId: DEMO.palmPantryId,
    branchId: DEMO.palmPantryBranchId,
    status,
    source: 'IN_STORE',
    lines,
    money: money(lines),
    allowedMethods: ['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'DEMO_WALLET'],
    version: status === 'DRAFT' ? 1 : 3,
    isSimulated: true,
    reservationExpiresAt: '2026-12-14T13:52:42.619Z',
    loyaltyStatus: paid ? 'PENDING_SYNC' : 'PENDING_PAYMENT',
    ...(paid ? { orderIds: [fixtureId()] } : {}),
    ...overrides,
  };
}

/** A completed stall order (real sample: 2 × Dates pack, cash, stamped). */
export function orderFixture(overrides: Partial<Order> = {}): Order {
  const lines = overrides.lines ?? [lineFixture({ quantity: 2 })];
  return {
    id: fixtureId(),
    reference: 'LW-5CS58TK5DM',
    businessId: DEMO.palmPantryId,
    checkoutId: fixtureId(),
    channel: 'IN_STORE',
    status: 'COMPLETED',
    financialStatus: 'PAID',
    lines,
    money: money(lines),
    assurance: 'MERCHANT_CONFIRMED',
    stampStatus: 'AWARDED',
    canReview: true,
    version: 1,
    fulfillment: {
      mode: 'HANDOVER',
      status: 'DELIVERED',
      publicInstructions: 'Items are handed over at the merchant counter.',
      deliveredAt: '2026-12-06T00:33:59.618Z',
    },
    completedAt: '2026-12-06T00:33:59.618Z',
    ...overrides,
  };
}

/** owner1 at Palm Pantry (OWNER, all branches) unless overridden; `role: 'STAFF'` gives the cashier's permissions. */
export function membershipFixture(overrides: Partial<Membership> = {}): Membership {
  const staff = overrides.role === 'STAFF';
  return {
    id: fixtureId(),
    businessId: DEMO.palmPantryId,
    userId: '00000000-0000-4000-8000-000000000020',
    role: 'OWNER',
    permissions: staff
      ? ['branches.read', 'business.read', 'checkout.create', 'checkout.read', 'inventory.read', 'orders.fulfill', 'orders.read', 'payments.confirm_manual', 'products.read', 'receipts.issue_claim', 'rewards.redeem', 'shift.read', 'visits.verify']
      : ['analytics.read', 'branches.read', 'branches.write', 'business.profile.write', 'business.read', 'checkout.create', 'checkout.read', 'finance.read', 'inventory.read', 'members.manage', 'orders.fulfill', 'orders.read', 'orders.refund', 'payments.confirm_manual', 'products.read', 'products.write', 'receipts.issue_claim', 'rewards.redeem', 'visits.verify'],
    branchIds: staff ? [DEMO.palmPantryBranchId] : [],
    allBranches: !staff,
    status: 'ACTIVE',
    ...overrides,
  };
}

export function accessFixture(overrides: Partial<AccessContext> = {}): AccessContext {
  return { businessMemberships: [membershipFixture()], regionMemberships: [], platformPermissions: [], ...overrides };
}

const ERROR_STATUS: Record<string, number> = {
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  RECENT_AUTH_REQUIRED: 401,
  PERMISSION_DENIED: 403,
  CSRF_INVALID: 403,
  FEATURE_DISABLED: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  VERSION_CONFLICT: 412,
  RATE_LIMITED: 429,
  QR_EXPIRED: 410,
  CHECKOUT_EXPIRED: 410,
  CLAIM_EXPIRED: 410,
  INTERNAL_ERROR: 500,
  PROVIDER_UNAVAILABLE: 503,
  NETWORK_ERROR: 0,
  TIMEOUT: 0,
};

/** `apiErrorFixture('RATE_LIMITED', { retryAfterSeconds: 27 })`; unknown codes default to 409. */
export function apiErrorFixture(
  code: string,
  init: { status?: number; message?: string; requestId?: string; details?: ApiError['details']; retryAfterSeconds?: number } = {},
): ApiError {
  return new ApiError(init.status ?? ERROR_STATUS[code] ?? 409, code, init.message ?? code, {
    requestId: init.requestId ?? '5409e8ff-0000-4000-8000-000000000000',
    details: init.details ?? (code === 'RATE_LIMITED' ? [{ retryAfterSeconds: init.retryAfterSeconds ?? 30 }] : []),
    retryAfterSeconds: init.retryAfterSeconds,
  });
}

/**
 * Freeze `Date.now()` / `new Date()` at an instant (e.g. a UAE-midnight boundary) without a test framework:
 *   const clock = fakeClock('2026-12-25T20:30:00Z'); …; clock.advance(60_000); …; clock.restore();
 * (Timers are not faked: use the runner's fake timers for setTimeout/setInterval.)
 */
export function fakeClock(iso: string | number | Date) {
  const RealDate = Date;
  let now = new RealDate(iso).getTime();
  class FakeDate extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      if (args.length === 0) super(now);
      else super(args[0]);
    }
    static override now() {
      return now;
    }
  }
  globalThis.Date = FakeDate as DateConstructor;
  return {
    now: () => now,
    set: (value: string | number | Date) => {
      now = new RealDate(value).getTime();
    },
    advance: (ms: number) => {
      now += ms;
    },
    restore: () => {
      globalThis.Date = RealDate;
    },
  };
}
