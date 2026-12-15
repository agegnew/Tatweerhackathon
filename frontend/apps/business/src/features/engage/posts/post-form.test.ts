import { describe, expect, it } from 'vitest';
import type { Offer, Post } from '../shared/api';
import { copyPostForm, emptyPostForm, postFieldOf, postToForm, promoteOfferForm, validatePost } from './post-form';

const NOW = Date.parse('2026-12-15T06:02:30Z'); // 10:02 UAE
const BRANCH = '00000000-0000-4000-8000-000000000200';

const post: Post = {
  id: '7082f6ff-0000-4000-8000-000000000001',
  businessId: '00000000-0000-4000-8000-000000000100',
  branchId: BRANCH,
  kind: 'PRODUCT',
  title: { en: 'Honey of the week' },
  body: { en: 'Golden and local.', ar: 'ذهبي ومحلي.' },
  productId: '00000000-0000-4000-8000-000000000301',
  startsAt: '2026-12-14T06:00:00.000Z',
  endsAt: '2027-01-31T18:00:00.000Z',
  status: 'PUBLISHED',
};

describe('post form', () => {
  it('a fresh announcement starts now and ends in 3 days', () => {
    const form = emptyPostForm(NOW);
    expect(form.start).toBe('2026-12-15T10:02');
    expect(form.end).toBe('2026-12-18T22:00');
  });

  it('sends the full state for the kind (PATCH replaces), and an end is needed only to publish', () => {
    const form = { ...postToForm(post) };
    expect(form).toMatchObject({ kind: 'PRODUCT', branchId: BRANCH, showAr: true, end: '2027-01-31T22:00' });
    const { input } = validatePost(form, NOW, { publish: false });
    expect(input).toEqual({
      kind: 'PRODUCT',
      title: { en: 'Honey of the week' },
      body: { en: 'Golden and local.', ar: 'ذهبي ومحلي.' },
      branchId: BRANCH,
      productId: '00000000-0000-4000-8000-000000000301',
      startsAt: '2026-12-14T10:00:00+04:00',
      endsAt: '2027-01-31T22:00:00+04:00',
    });
    const noEnd = { ...form, end: '' };
    expect(validatePost(noEnd, NOW, { publish: false }).input).not.toHaveProperty('endsAt');
    expect(validatePost(noEnd, NOW, { publish: true }).errors).toEqual({ end: 'endRequired' });
  });

  it('checks the publish rules', () => {
    const video = { ...emptyPostForm(NOW, 'VIDEO'), titleEn: 'Harvest' };
    expect(validatePost(video, NOW, { publish: true }).errors).toEqual({ media: 'video' });
    expect(validatePost(video, NOW, { publish: false }).errors).toEqual({});
    const offer = { ...emptyPostForm(NOW, 'LIVE_OFFER'), titleEn: 'x', end: '2027-04-01T10:00' };
    expect(validatePost(offer, NOW, { publish: true }).errors).toEqual({ offerId: 'offer', end: 'tooLong' });
    const past = { ...emptyPostForm(NOW), titleEn: 'x', start: '2026-12-10T10:00', end: '2026-12-11T10:00' };
    expect(validatePost(past, NOW, { publish: true }).errors).toEqual({ end: 'endPassed' });
    const arOnly = { ...emptyPostForm(NOW), titleEn: 'x', showAr: true, bodyAr: 'نص' };
    expect(validatePost(arOnly, NOW, { publish: false }).errors).toEqual({ bodyEn: 'bodyNeedsEn' });
  });

  it('promotes an offer inside its window and copies a post with a fresh window', () => {
    const offer = { id: 'o1', title: { en: '15% off Dates pack' }, startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-20T18:00:00Z' } as Offer;
    expect(promoteOfferForm(offer, NOW)).toMatchObject({ kind: 'LIVE_OFFER', offerId: 'o1', titleEn: '15% off Dates pack', start: '2026-12-15T10:02', end: '2026-12-20T22:00' });
    expect(copyPostForm(post, NOW)).toMatchObject({ kind: 'PRODUCT', start: '2026-12-15T10:02', end: '2026-12-18T22:00', titleEn: 'Honey of the week' });
    expect(postFieldOf('endsAt')).toBe('end');
    expect(postFieldOf('body.en')).toBe('bodyEn');
  });
});
