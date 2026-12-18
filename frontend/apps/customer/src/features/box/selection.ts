'use client';

// The visitor's Liwa Box choices, kept in this browser per campaign (`liwa.box.v1:{campaignId}`), so they survive a
// reload or a sign-in. The held checkout of the box (after "Reserve and pay") is kept per tab in sessionStorage, so a
// reload resumes the payment instead of holding a second box.
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { readStored, useStored, writeStored } from '@/features/checkout/stored';
import type { Selection } from './types';

export interface StoredSelection {
  version: number;
  items: Selection;
}

export interface HeldBox {
  checkoutId: string;
  quoteId: string;
}

export const selectionKey = (campaignId: string) => `liwa.box.v1:${campaignId}`;
export const heldBoxKey = (campaignId: string) => `liwa.box.checkout.v1:${campaignId}`;

export function useStoredSelection(campaignId: string): StoredSelection | null {
  return useStored<StoredSelection>('local', selectionKey(campaignId));
}

/** Set one item's quantity (0 removes it), saving the selection under the campaign version it was made for. */
export function setBoxQuantity(campaignId: string, version: number, base: Selection, campaignProductId: string, quantity: number): void {
  const items: Selection = { ...base };
  if (quantity > 0) items[campaignProductId] = quantity;
  else delete items[campaignProductId];
  writeStored<StoredSelection>('local', selectionKey(campaignId), Object.keys(items).length ? { version, items } : null);
}

/** Replace the whole selection at once ("Fill for me", "Start over"). */
export function setBoxSelection(campaignId: string, version: number, items: Selection): void {
  const kept: Selection = Object.fromEntries(Object.entries(items).filter(([, q]) => q > 0));
  writeStored<StoredSelection>('local', selectionKey(campaignId), Object.keys(kept).length ? { version, items: kept } : null);
}

export function clearBoxSelection(campaignId: string): void {
  writeStored('local', selectionKey(campaignId), null);
}

export function useHeldBox(campaignId: string): HeldBox | null {
  return useStored<HeldBox>('session', heldBoxKey(campaignId));
}

export function holdBox(campaignId: string, held: HeldBox | null): void {
  writeStored('session', heldBoxKey(campaignId), held);
}

export function readHeldBox(campaignId: string): HeldBox | null {
  return readStored<HeldBox>('session', heldBoxKey(campaignId));
}
