import { TRANSACTIONAL_TEMPLATES } from './templates';

const BIZ = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const render = (type: string, payload: Record<string, unknown>, ar = false) =>
  TRANSACTIONAL_TEMPLATES[type].render({ payload, ar, businessName: 'Palm Pantry (synthetic)' });

/** Notice links are app routes that the apps really serve (no API paths, no dead customer routes). */
describe('transactional notice action paths', () => {
  it('sends a campaign invitation to the business app campaign page of that business', () => {
    expect(render('campaign.participation.invited', { businessId: BIZ, participationId: ID }).actionPath).toBe(`/business/${BIZ}/campaigns/${ID}`);
    expect(render('campaign.participation.invited', { businessId: BIZ, participationId: ID }, true).actionPath).toBe(`/business/${BIZ}/campaigns/${ID}`);
    expect(render('campaign.participation.invited', { participationId: ID }).actionPath).toBeUndefined();
  });

  it('sends a ready data export to the privacy section of the account page', () => {
    expect(render('privacy.export.ready', { privacyRequestId: ID }).actionPath).toBe('/account#privacy');
  });

  it('never links to an API path or a settings route', () => {
    const payload = { businessId: BIZ, participationId: ID, orderId: ID, privacyRequestId: ID, stampId: ID, rewardGrantId: ID, refundId: ID };
    for (const [type, template] of Object.entries(TRANSACTIONAL_TEMPLATES)) {
      const path = template.render({ payload, ar: false, businessName: null }).actionPath;
      if (path === undefined) continue;
      expect([type, path.startsWith('/')]).toEqual([type, true]);
      expect([type, /^\/(v1|api)\//.test(path) || path.startsWith('/settings') || path.startsWith('/merchant')]).toEqual([type, false]);
    }
  });
});
