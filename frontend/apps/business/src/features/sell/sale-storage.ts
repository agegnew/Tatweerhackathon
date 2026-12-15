// What this device remembers about a sale (biz-sell §2.1/§2.2). The checkout link and the receipt-claim link are
// returned only once by the API, so they live in sessionStorage for this tab; they are never logged. Recent sales
// (no list endpoint yet) live in localStorage, without any link or token.
import { readBiz, removeBiz, writeBiz } from '@/core/storage';

export interface StoredSale {
  checkoutUrl: string;
  qrExpiresAt: string;
  /** Version right after open: a later OPEN version means a customer claimed the code. */
  openedVersion: number;
}

export interface StoredClaim {
  claimUrl: string;
  claimExpiresAt: string;
  receiptReference: string;
}

export interface RecentSale {
  checkoutId: string;
  at: string;
  totalMinor: number;
}

export interface BasketLine {
  variantId: string;
  quantity: number;
}

export interface StoredBasket {
  branchId: string | null;
  offerId: string | null;
  lines: BasketLine[];
}

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const saleKey = (checkoutId: string) => `sale.${checkoutId}`;
const claimKey = (checkoutId: string) => `claim.${checkoutId}`;
const tenderKey = (checkoutId: string) => `tender.${checkoutId}`;

export function readSale(checkoutId: string): StoredSale | null {
  const v = parse<StoredSale>(readBiz(saleKey(checkoutId)));
  return v && typeof v.checkoutUrl === 'string' && typeof v.qrExpiresAt === 'string' ? v : null;
}

export function writeSale(checkoutId: string, sale: StoredSale): void {
  writeBiz(saleKey(checkoutId), JSON.stringify(sale));
}

export function forgetSaleLink(checkoutId: string): void {
  removeBiz(saleKey(checkoutId));
}

export function readClaim(checkoutId: string): StoredClaim | null {
  const v = parse<StoredClaim>(readBiz(claimKey(checkoutId)));
  return v && typeof v.claimUrl === 'string' ? v : null;
}

export function writeClaim(checkoutId: string, claim: StoredClaim): void {
  writeBiz(claimKey(checkoutId), JSON.stringify({ claimUrl: claim.claimUrl, claimExpiresAt: claim.claimExpiresAt, receiptReference: claim.receiptReference }));
}

/** Cash received and change, remembered for the receipt summary (display only). */
export function readTender(checkoutId: string): { tenderedMinor: number; changeMinor: number } | null {
  return parse(readBiz(tenderKey(checkoutId)));
}

export function writeTender(checkoutId: string, tenderedMinor: number, changeMinor: number): void {
  writeBiz(tenderKey(checkoutId), JSON.stringify({ tenderedMinor, changeMinor }));
}

export function readRecentSales(businessId: string): RecentSale[] {
  const v = parse<RecentSale[]>(readBiz(`${businessId}.recentSales`, 'local'));
  return Array.isArray(v) ? v.filter((r) => r && typeof r.checkoutId === 'string').slice(0, 5) : [];
}

export function pushRecentSale(businessId: string, sale: RecentSale): void {
  const next = [sale, ...readRecentSales(businessId).filter((r) => r.checkoutId !== sale.checkoutId)].slice(0, 5);
  writeBiz(`${businessId}.recentSales`, JSON.stringify(next), 'local');
}

export function readBasket(businessId: string): StoredBasket | null {
  const v = parse<StoredBasket>(readBiz(`${businessId}.basket`));
  if (!v || !Array.isArray(v.lines)) return null;
  return {
    branchId: typeof v.branchId === 'string' ? v.branchId : null,
    offerId: typeof v.offerId === 'string' ? v.offerId : null,
    lines: v.lines.filter((l) => l && typeof l.variantId === 'string' && Number.isInteger(l.quantity) && l.quantity > 0).slice(0, 50),
  };
}

export function writeBasket(businessId: string, basket: StoredBasket): void {
  if (basket.lines.length === 0 && !basket.offerId) removeBiz(`${businessId}.basket`);
  else writeBiz(`${businessId}.basket`, JSON.stringify(basket));
}
