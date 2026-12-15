import { describe, expect, it } from 'vitest';
import { resolveActionPath, sameLiwaDay, senderNameFromTitle, senderOf, topicOf } from './action-path';

const SHOP = '00000000-0000-4000-8000-000000000100';
const REGION = '00000000-0000-4000-8000-000000000001';

describe('resolveActionPath', () => {
  it('keeps customer routes as they are', () => {
    expect(resolveActionPath('/orders/abc')).toEqual({ kind: 'app', href: '/orders/abc' });
    expect(resolveActionPath('/passport/stamps/s1')).toEqual({ kind: 'app', href: '/passport/stamps/s1' });
    expect(resolveActionPath('/rewards')).toEqual({ kind: 'app', href: '/rewards' });
    expect(resolveActionPath(`/businesses/${SHOP}#reviews`)).toEqual({ kind: 'app', href: `/businesses/${SHOP}#reviews` });
  });

  it('maps the old and doc route names', () => {
    expect(resolveActionPath('/return')).toEqual({ kind: 'app', href: '/events' });
    expect(resolveActionPath('/live')).toEqual({ kind: 'app', href: '/feed' });
    expect(resolveActionPath('/settings/privacy/x1')).toEqual({ kind: 'app', href: '/account#privacy' });
    expect(resolveActionPath('/returning')).toEqual({ kind: 'app', href: '/returning' });
  });

  it('sends business and admin links through a full page load', () => {
    expect(resolveActionPath('/merchant/campaign-participations/p1')).toEqual({ kind: 'external', href: '/business' });
    expect(resolveActionPath(`/business/${SHOP}/campaigns/p1`)).toEqual({ kind: 'external', href: `/business/${SHOP}/campaigns/p1` });
    expect(resolveActionPath('/admin')).toEqual({ kind: 'external', href: '/admin' });
    // The customer store pages start with "/business" too, but are not the business app.
    expect(resolveActionPath(`/businesses/${SHOP}`)).toEqual({ kind: 'app', href: `/businesses/${SHOP}` });
  });

  it('never leads off-site', () => {
    expect(resolveActionPath(undefined)).toBeNull();
    expect(resolveActionPath('')).toBeNull();
    expect(resolveActionPath('https://example.com')).toBeNull();
    expect(resolveActionPath('//example.com/x')).toBeNull();
    expect(resolveActionPath('/\\example.com')).toBeNull();
    expect(resolveActionPath('orders/1')).toBeNull();
  });
});

describe('topicOf', () => {
  it('reads the topic from the kind and the link', () => {
    expect(topicOf({ kind: 'MARKETING', actionPath: `/businesses/${SHOP}` })).toBe('news');
    expect(topicOf({ kind: 'TRANSACTIONAL', actionPath: '/orders/1' })).toBe('order');
    expect(topicOf({ kind: 'TRANSACTIONAL', actionPath: '/passport/stamps/1' })).toBe('passport');
    expect(topicOf({ kind: 'TRANSACTIONAL', actionPath: '/rewards' })).toBe('reward');
    expect(topicOf({ kind: 'TRANSACTIONAL', actionPath: `/businesses/${SHOP}#reviews` })).toBe('review');
    expect(topicOf({ kind: 'TRANSACTIONAL' })).toBe('update');
  });
});

describe('senderOf', () => {
  it('prefers the sender the API sends', () => {
    expect(senderOf({ kind: 'MARKETING', actionPath: '/return', sender: { type: 'BUSINESS', id: SHOP, name: { en: 'Palm' } } }, REGION)).toEqual({
      type: 'BUSINESS',
      id: SHOP,
    });
  });

  it('falls back to the newsletter link', () => {
    expect(senderOf({ kind: 'MARKETING', actionPath: `/businesses/${SHOP}` }, REGION)).toEqual({ type: 'BUSINESS', id: SHOP });
    expect(senderOf({ kind: 'MARKETING', actionPath: '/return' }, REGION)).toEqual({ type: 'REGION', id: REGION });
    expect(senderOf({ kind: 'MARKETING', actionPath: '/somewhere' }, REGION)).toBeNull();
    expect(senderOf({ kind: 'TRANSACTIONAL', actionPath: `/businesses/${SHOP}` }, REGION)).toBeNull();
  });
});

describe('senderNameFromTitle', () => {
  it('reads "<sender>: <subject>"', () => {
    expect(senderNameFromTitle('Demo Palm Pantry: Fresh dates this weekend')).toBe('Demo Palm Pantry');
    expect(senderNameFromTitle('Order completed')).toBeNull();
  });
});

describe('sameLiwaDay', () => {
  it('compares calendar days in Liwa time', () => {
    // 21:30 UTC on 14 Dec is 01:30 on 15 Dec in Liwa (UTC+4).
    expect(sameLiwaDay('2026-12-14T21:30:00Z', '2026-12-15T08:00:00Z')).toBe(true);
    expect(sameLiwaDay('2026-12-14T19:30:00Z', '2026-12-15T08:00:00Z')).toBe(false);
    expect(sameLiwaDay('not a date', '2026-12-15T08:00:00Z')).toBe(false);
  });
});
