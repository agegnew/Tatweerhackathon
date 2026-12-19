import { describe, expect, it } from 'vitest';
import { countOf, MAX_EACH, oneLine, toSheets } from './sheets';

describe('toSheets', () => {
  it('gives each product one row and keeps its stickers together', () => {
    expect(toSheets(['a', 'b'], {})).toEqual([['a', 'a', 'a', 'b', 'b', 'b']]);
  });

  it('starts a new sheet after twelve', () => {
    const sheets = toSheets(['a', 'b'], { a: 10, b: 5 });
    expect(sheets.map((s) => s.length)).toEqual([12, 3]);
    expect(sheets[1]).toEqual(['b', 'b', 'b']);
  });

  it('leaves out a product set to none, and has no sheet when all are', () => {
    expect(toSheets(['a', 'b'], { a: 0, b: 1 })).toEqual([['b']]);
    expect(toSheets(['a'], { a: 0 })).toEqual([]);
  });

  it('never prints more than the limit', () => {
    expect(countOf('a', { a: 999 })).toBe(MAX_EACH);
    expect(countOf('a', { a: -4 })).toBe(0);
  });
});

describe('oneLine', () => {
  it('turns line breaks into spaces', () => {
    expect(oneLine('  Our own palms.\n\nThank you. ')).toBe('Our own palms. Thank you.');
  });
});
