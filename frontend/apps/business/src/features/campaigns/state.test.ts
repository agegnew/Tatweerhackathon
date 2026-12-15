import { describe, expect, it } from 'vitest';
import { actionsFor, chipState, groupOf, servedVersionOf } from './state';

const p = (status: 'INVITED' | 'PROPOSED' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN', campaignVersion = 1) => ({ status, campaignVersion });

describe('campaign chip and actions', () => {
  it('invitations need an answer', () => {
    expect(chipState(p('INVITED'), 'DRAFT', null)).toBe('INVITED');
    expect(actionsFor('INVITED')).toEqual({ primary: 'accept', secondary: 'decline' });
    expect(chipState(p('PROPOSED', 2), 'PUBLISHED', 1)).toBe('PROPOSED');
    expect(actionsFor('PROPOSED')).toEqual({ primary: 'acceptNew', secondary: 'decline' });
    expect(groupOf('PROPOSED')).toBe('needs');
  });

  it('accepted terms are live only when that version is served', () => {
    expect(chipState(p('ACCEPTED'), 'PUBLISHED', 1)).toBe('LIVE');
    expect(chipState(p('ACCEPTED'), 'PAUSED', 1)).toBe('PAUSED');
    expect(chipState(p('ACCEPTED'), 'DRAFT', null)).toBe('WAITING');
    expect(chipState(p('ACCEPTED', 2), 'PUBLISHED', 1)).toBe('WAITING');
    expect(actionsFor('LIVE')).toEqual({ primary: 'reduce', secondary: 'leave' });
    expect(actionsFor('WAITING')).toEqual({ primary: 'update', secondary: 'leave' });
    expect(groupOf('LIVE')).toBe('yours');
  });

  it('ended, cancelled, declined and withdrawn are past with no actions', () => {
    expect(chipState(p('ACCEPTED'), 'ENDED', 1)).toBe('ENDED');
    expect(chipState(p('INVITED'), 'CANCELLED', null)).toBe('CANCELLED');
    expect(chipState(p('DECLINED'), 'PUBLISHED', 1)).toBe('DECLINED');
    expect(chipState(p('WITHDRAWN'), 'PUBLISHED', 1)).toBe('WITHDRAWN');
    for (const c of ['ENDED', 'CANCELLED', 'DECLINED', 'WITHDRAWN'] as const) {
      expect(actionsFor(c)).toEqual({ primary: null, secondary: null });
      expect(groupOf(c)).toBe('past');
    }
  });

  it('falls back to the participation version when the served read failed', () => {
    expect(servedVersionOf(undefined, 'PUBLISHED', { campaignVersion: 3 })).toBe(3);
    expect(servedVersionOf(undefined, 'DRAFT', { campaignVersion: 3 })).toBeNull();
    expect(servedVersionOf(null, 'PUBLISHED', { campaignVersion: 3 })).toBeNull();
    expect(servedVersionOf(2, 'PUBLISHED', { campaignVersion: 3 })).toBe(2);
  });
});
