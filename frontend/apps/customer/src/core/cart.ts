'use client';

import { useSyncExternalStore } from 'react';

// One-merchant order basket, kept in this browser only. Prices here are for display while browsing;
// the server prices the order again when it is placed, and that is the amount the visitor pays.

export interface CartLine {
  variantId: string;
  productName: string;
  label: string;
  unitPriceMinor: number;
  quantity: number;
}

export interface Cart {
  businessId: string;
  businessName: string;
  branchId: string;
  branchName: string;
  lines: CartLine[];
}

const KEY = 'liwa.cart.v1';
const listeners = new Set<() => void>();
let cache: { raw: string | null; cart: Cart | null } = { raw: null, cart: null };

function read(): Cart | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(KEY);
  if (raw !== cache.raw) {
    let cart: Cart | null = null;
    try {
      cart = raw ? (JSON.parse(raw) as Cart) : null;
    } catch {
      cart = null;
    }
    cache = { raw, cart };
  }
  return cache.cart;
}

function write(cart: Cart | null): void {
  if (!cart || cart.lines.length === 0) window.localStorage.removeItem(KEY);
  else window.localStorage.setItem(KEY, JSON.stringify(cart));
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useCart(): Cart | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export const cart = {
  /** Sets a line's quantity (0 removes it). Starting a basket at another business replaces the old one. */
  setQuantity(owner: Omit<Cart, 'lines'>, line: Omit<CartLine, 'quantity'>, quantity: number): void {
    const current = read();
    const base: Cart = current && current.businessId === owner.businessId ? current : { ...owner, lines: [] };
    const others = base.lines.filter((l) => l.variantId !== line.variantId);
    const lines = quantity > 0 ? [...others, { ...line, quantity }] : others;
    const order = base.lines.map((l) => l.variantId);
    lines.sort((a, b) => (order.indexOf(a.variantId) + 1 || 1e9) - (order.indexOf(b.variantId) + 1 || 1e9));
    write({ ...base, lines });
  },
  clear(): void {
    write(null);
  },
};

export function cartCount(c: Cart | null): number {
  return c?.lines.reduce((n, l) => n + l.quantity, 0) ?? 0;
}

export function cartEstimateMinor(c: Cart | null): number {
  return c?.lines.reduce((n, l) => n + l.unitPriceMinor * l.quantity, 0) ?? 0;
}
