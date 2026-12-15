import { afterEach, describe, expect, it, vi } from 'vitest';
import { levelOf, rememberMyReview, replyText, reviewsVersionQuery, storedReviewId } from './reviews-api';

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('replyText', () => {
  it('reads the public string reply and the managed { body } reply', () => {
    expect(replyText({ reply: '  Thank you!  ' })).toBe('Thank you!');
    expect(replyText({ reply: { body: 'Shukran', repliedAt: '2026-12-14T10:00:00Z' } })).toBe('Shukran');
  });

  it('is empty without a reply', () => {
    expect(replyText({ reply: null })).toBe('');
    expect(replyText({})).toBe('');
  });
});

describe('levelOf', () => {
  it('names each star level', () => {
    expect([1, 2, 3, 4, 5].map((n) => levelOf(n as 1 | 2 | 3 | 4 | 5))).toEqual(['poor', 'fair', 'good', 'veryGood', 'excellent']);
  });
});

describe('reviewsVersionQuery', () => {
  it('adds nothing on the server', () => {
    expect(reviewsVersionQuery()).toBe('');
    expect(reviewsVersionQuery('&')).toBe('');
  });
});

describe('remembered review ids', () => {
  it('stores ids only and finds them per order', () => {
    const local = fakeStorage();
    vi.stubGlobal('window', { localStorage: local, sessionStorage: fakeStorage() });
    rememberMyReview('order-1', 'review-1');
    expect(storedReviewId('order-1')).toBe('review-1');
    expect(storedReviewId('order-2')).toBeUndefined();
    expect(JSON.parse(local.data.get('liwa.myReviews.v1') ?? '{}')).toEqual({ 'order-1': 'review-1' });
  });

  it('keeps only the latest 50, counting a re-saved order as newest', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage(), sessionStorage: fakeStorage() });
    for (let i = 0; i < 50; i += 1) rememberMyReview(`order-${i}`, `review-${i}`);
    rememberMyReview('order-0', 'review-0b');
    rememberMyReview('order-50', 'review-50');
    expect(storedReviewId('order-0')).toBe('review-0b');
    expect(storedReviewId('order-1')).toBeUndefined();
    expect(storedReviewId('order-50')).toBe('review-50');
  });

  it('survives blocked or broken storage', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => '{not json',
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(() => rememberMyReview('order-1', 'review-1')).not.toThrow();
    expect(storedReviewId('order-1')).toBeUndefined();
  });
});
