import { IMPACT_DEFINITIONS, IMPACT_WARNINGS, ImpactWarningCode, WARNINGS, warningList } from './metric-definitions';
import type { ReportWindow } from './report-window';

/** Flat aggregate row of ImpactQueries (int8 and numeric are parsed to numbers by core/database/pg-types). */
export interface ImpactRow {
  verifiedBusinesses: number;
  pendingBusinesses: number;
  includesDemoBusinesses: boolean;
  earningBusinesses: number;
  simulatedEarningBusinesses: number;
  newlyEarningBusinesses: number;
  largestBusinessShareBp: number | null;
  campaignBusinesses: number;
  recordedCompletedOrders: number;
  recordedGrossMinor: number;
  recordedRefundedMinor: number;
  simulatedCompletedOrders: number;
  simulatedGrossMinor: number;
  simulatedRefundedMinor: number;
  recordedInStoreNetMinor: number;
  recordedOnlineNetMinor: number;
  guestOrders: number;
  customers: number;
  multiBusinessCustomers: number;
  customerOrders: number;
  repeatOrders: number;
  continuedOnlineRecorded: number;
  continuedOnlineSimulated: number;
  passportsStarted: number;
  stampCollectors: number;
  recordedStampsAwarded: number;
  simulatedStampsAwarded: number;
  rewardsRedeemed: number;
  followsAdded: number;
  marketingOptIns: number;
  reviewsPublished: number;
  averageRating: number | null;
  eventsPublished: number;
  postsPublished: number;
  boxesSold: number;
  boxSalesMinor: number;
  sponsorUsedMinor: number;
  merchantPayoutsAgreedMinor: number;
  boxBusinesses: number;
  merchantPayoutsReleasedMinor: number;
  sponsorCommittedMinor: number;
}

export interface ImpactDayRow {
  date: string;
  recordedOrders: number;
  recordedNetMinor: number;
  simulatedOrders: number;
  simulatedNetMinor: number;
  earningBusinesses: number;
}

/** OpenAPI RegionalImpact. Aggregates only: no business, customer or owner identifiers or names. */
export interface RegionalImpact {
  regionId: string;
  from: string;
  to: string;
  timezone: string;
  currency: 'AED';
  generatedAt: string;
  includesDemoBusinesses: boolean;
  who: {
    verifiedBusinesses: number;
    pendingBusinesses: number;
    earningBusinesses: number;
    simulatedEarningBusinesses: number;
    newlyEarningBusinesses: number;
    campaignBusinesses: number;
    boxBusinesses: number;
    largestBusinessShareBp: number | null;
  };
  gains: {
    recorded: {
      completedOrders: number;
      grossMinor: number;
      refundedMinor: number;
      netMinor: number;
      inStoreNetMinor: number;
      onlineNetMinor: number;
      averageNetPerEarningBusinessMinor: number | null;
    };
    simulated: { completedOrders: number; grossMinor: number; refundedMinor: number; netMinor: number };
    liwaBox: {
      isSimulated: true;
      boxesSold: number;
      boxSalesMinor: number;
      merchantPayoutsAgreedMinor: number;
      merchantPayoutsReleasedMinor: number;
      sponsorCommittedMinor: number;
      sponsorUsedMinor: number;
    };
    rewardsRedeemed: number;
  };
  proof: {
    customers: number;
    customerOrders: number;
    repeatOrders: number;
    multiBusinessCustomers: number;
    continuedOnlineOrders: { recorded: number; simulated: number };
    guestOrders: number;
    passportsStarted: number;
    stampCollectors: number;
    stampsAwarded: { recorded: number; simulated: number };
    reviewsPublished: number;
    averageRating: number | null;
    followsAdded: number;
    marketingOptIns: number;
    eventsPublished: number;
    postsPublished: number;
  };
  days: ImpactDayRow[];
  definitions: Record<string, string>;
  /** English sentences, for reading as is. */
  warnings: string[];
  /** Stable code of each warning, same order as `warnings`: clients render their own (e.g. Arabic) copy from these. */
  warningCodes: ImpactWarningCode[];
}

/** Small samples: below these the figures are directional evidence, not a measured effect. */
const SMALL_EARNING_BUSINESSES = 5;
const SMALL_CUSTOMERS = 10;

/** Pure: maps the flat aggregate row and the daily series into the nested contract shape, with definitions and warnings. */
export function buildImpact(
  input: { regionId: string; timezone: string; window: ReportWindow; now?: Date },
  row: ImpactRow,
  days: ImpactDayRow[],
): RegionalImpact {
  const recordedNet = row.recordedGrossMinor - row.recordedRefundedMinor;
  const share = row.largestBusinessShareBp === null ? null : Math.min(10_000, Math.max(0, row.largestBusinessShareBp));
  const notes = warningList<ImpactWarningCode>();
  if (row.includesDemoBusinesses) notes.add('DEMO_BUSINESSES', IMPACT_WARNINGS.demoBusinesses);
  if (row.simulatedCompletedOrders > 0 || row.boxesSold > 0) notes.add('SIMULATED', WARNINGS.simulated);
  if (row.guestOrders > 0) notes.add('UNCLAIMED_GUESTS', WARNINGS.unclaimedGuests(row.guestOrders));
  if (row.earningBusinesses < SMALL_EARNING_BUSINESSES || row.customers < SMALL_CUSTOMERS) notes.add('SMALL_NUMBERS', IMPACT_WARNINGS.smallNumbers);
  if (row.recordedCompletedOrders + row.simulatedCompletedOrders === 0) notes.add('NO_SALES', WARNINGS.noSales);

  return {
    regionId: input.regionId,
    from: input.window.from.toISOString(),
    to: input.window.to.toISOString(),
    timezone: input.timezone,
    currency: 'AED',
    generatedAt: (input.now ?? new Date()).toISOString(),
    includesDemoBusinesses: row.includesDemoBusinesses,
    who: {
      verifiedBusinesses: row.verifiedBusinesses,
      pendingBusinesses: row.pendingBusinesses,
      earningBusinesses: row.earningBusinesses,
      simulatedEarningBusinesses: row.simulatedEarningBusinesses,
      newlyEarningBusinesses: row.newlyEarningBusinesses,
      campaignBusinesses: row.campaignBusinesses,
      boxBusinesses: row.boxBusinesses,
      largestBusinessShareBp: share,
    },
    gains: {
      recorded: {
        completedOrders: row.recordedCompletedOrders,
        grossMinor: row.recordedGrossMinor,
        refundedMinor: row.recordedRefundedMinor,
        netMinor: recordedNet,
        inStoreNetMinor: row.recordedInStoreNetMinor,
        onlineNetMinor: row.recordedOnlineNetMinor,
        averageNetPerEarningBusinessMinor: row.earningBusinesses ? Math.floor(recordedNet / row.earningBusinesses) : null,
      },
      simulated: {
        completedOrders: row.simulatedCompletedOrders,
        grossMinor: row.simulatedGrossMinor,
        refundedMinor: row.simulatedRefundedMinor,
        netMinor: row.simulatedGrossMinor - row.simulatedRefundedMinor,
      },
      liwaBox: {
        isSimulated: true,
        boxesSold: row.boxesSold,
        boxSalesMinor: row.boxSalesMinor,
        merchantPayoutsAgreedMinor: row.merchantPayoutsAgreedMinor,
        merchantPayoutsReleasedMinor: row.merchantPayoutsReleasedMinor,
        sponsorCommittedMinor: row.sponsorCommittedMinor,
        sponsorUsedMinor: row.sponsorUsedMinor,
      },
      rewardsRedeemed: row.rewardsRedeemed,
    },
    proof: {
      customers: row.customers,
      customerOrders: row.customerOrders,
      repeatOrders: row.repeatOrders,
      multiBusinessCustomers: row.multiBusinessCustomers,
      continuedOnlineOrders: { recorded: row.continuedOnlineRecorded, simulated: row.continuedOnlineSimulated },
      guestOrders: row.guestOrders,
      passportsStarted: row.passportsStarted,
      stampCollectors: row.stampCollectors,
      stampsAwarded: { recorded: row.recordedStampsAwarded, simulated: row.simulatedStampsAwarded },
      reviewsPublished: row.reviewsPublished,
      averageRating: row.averageRating === null ? null : Number(row.averageRating),
      followsAdded: row.followsAdded,
      marketingOptIns: row.marketingOptIns,
      eventsPublished: row.eventsPublished,
      postsPublished: row.postsPublished,
    },
    days: days.map((d) => ({
      date: d.date,
      recordedOrders: d.recordedOrders,
      recordedNetMinor: d.recordedNetMinor,
      simulatedOrders: d.simulatedOrders,
      simulatedNetMinor: d.simulatedNetMinor,
      earningBusinesses: d.earningBusinesses,
    })),
    definitions: { ...IMPACT_DEFINITIONS },
    warnings: notes.warnings,
    warningCodes: notes.codes,
  };
}
