import { describe, expect, it } from 'vitest';
import { feeInput, parseFee } from './delivery-fee';

describe('delivery fee', () => {
  it('reads plain, decimal and Arabic amounts as fils', () => {
    expect(parseFee('25')).toBe(2500);
    expect(parseFee(' 25.5 ')).toBe(2550);
    expect(parseFee('٢٥٫٥٠')).toBe(2550);
    expect(parseFee('1,000')).toBe(100_000);
  });

  it('reads empty and 0 as free delivery', () => {
    expect(parseFee('')).toBe(0);
    expect(parseFee('0')).toBe(0);
  });

  it('refuses text, negatives and fees above AED 1,000', () => {
    expect(parseFee('free')).toBeNull();
    expect(parseFee('-5')).toBeNull();
    expect(parseFee('1000.01')).toBeNull();
    expect(parseFee('25.505')).toBeNull();
  });

  it('shows a saved fee the way it was typed', () => {
    expect(feeInput(2500)).toBe('25');
    expect(feeInput(2550)).toBe('25.50');
    expect(feeInput(0)).toBe('0');
  });
});
