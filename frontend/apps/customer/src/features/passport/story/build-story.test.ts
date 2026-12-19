import { describe, expect, it } from 'vitest';
import { buildStory, canPlay, storyLegs, STORY_MS, type StoryStamp } from './build-story';

const stamp = (businessId: string, time: string, more: Partial<StoryStamp> = {}): StoryStamp => ({
  businessId,
  status: 'ACTIVE',
  channel: 'IN_STORE',
  awardedAt: `2026-12-${time}:00.000Z`,
  ...more,
});
const shops = (...ids: string[]) => new Map(ids.map((id, i) => [id, { lng: 53.7 + i / 100, lat: 23.1 }]));
const names = (stamps: StoryStamp[], where = shops('a', 'b', 'c')) => buildStory(stamps, where).stops.map((s) => s.businessId);

describe('buildStory', () => {
  it('follows the trip in the order it happened, whatever order the stamps arrive in', () => {
    expect(names([stamp('c', '26T12:00'), stamp('a', '26T09:00'), stamp('b', '26T10:00')])).toEqual(['a', 'b', 'c']);
  });

  it('leaves out orders made from home and stamps taken back', () => {
    const stamps = [
      stamp('a', '26T09:00'),
      stamp('b', '26T10:00', { channel: 'ONLINE' }),
      stamp('b', '26T10:30', { channel: 'BOX' }),
      stamp('c', '26T11:00', { status: 'REVERSED' }),
    ];
    expect(names(stamps)).toEqual(['a']);
  });

  it('makes one stop of two stamps at the same shop', () => {
    expect(names([stamp('a', '26T09:00'), stamp('b', '26T10:00'), stamp('a', '26T11:00')])).toEqual(['a', 'b']);
  });

  it('skips a shop that is no longer on the map', () => {
    expect(names([stamp('a', '26T09:00'), stamp('gone', '26T10:00')])).toEqual(['a']);
  });

  it('flies to five of eight shops, the first and the last included, and still counts all eight', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const story = buildStory(
      ids.map((id, i) => stamp(id, `26T${10 + i}:00`)),
      shops(...ids),
    );
    expect(story.total).toBe(8);
    expect(story.stops).toHaveLength(5);
    expect(new Set(story.stops.map((s) => s.businessId)).size).toBe(5);
    expect(story.stops[0].businessId).toBe('a');
    expect(story.stops[4].businessId).toBe('h');
  });

  it('counts days as the people in Liwa do', () => {
    // 19:00 and 21:00 UTC are 23:00 and 01:00 the next day in the UAE.
    expect(buildStory([stamp('a', '26T19:00'), stamp('b', '26T21:00')], shops('a', 'b')).days).toBe(2);
    expect(buildStory([stamp('a', '26T09:00'), stamp('b', '26T11:00')], shops('a', 'b')).days).toBe(1);
  });
});

describe('canPlay', () => {
  it('needs two different shops', () => {
    expect(canPlay(buildStory([stamp('a', '26T09:00'), stamp('a', '26T10:00')], shops('a')))).toBe(false);
    expect(canPlay(buildStory([stamp('a', '26T09:00'), stamp('b', '26T10:00')], shops('a', 'b')))).toBe(true);
  });
});

describe('storyLegs', () => {
  const storyOf = (count: number) => {
    const ids = Array.from({ length: count }, (_, i) => `shop${i}`);
    return buildStory(
      ids.map((id, i) => stamp(id, `26T${10 + i}:00`)),
      shops(...ids),
    );
  };
  const length = (count: number) => storyLegs(storyOf(count).stops).reduce((ms, leg) => ms + leg.duration + (leg.hold ?? 0), 0);

  it('never lasts longer than 15 seconds', () => {
    for (const count of [2, 3, 4, 5, 8]) expect(length(count)).toBeLessThanOrEqual(STORY_MS);
    expect(length(5)).toBeGreaterThan(STORY_MS - 500);
  });

  it('visits every stop, then shows the whole way with the line complete', () => {
    const { stops } = storyOf(3);
    const legs = storyLegs(stops);
    expect(legs).toHaveLength(4);
    legs.slice(0, 3).forEach((leg, i) => expect(leg.center).toEqual([stops[i].lng, stops[i].lat]));
    expect(legs.map((leg) => leg.line)).toEqual([0, 0.5, 1, 1]);
  });
});
