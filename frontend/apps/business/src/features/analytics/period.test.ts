import { describe, expect, it } from 'vitest';
import { periodFromSearch, searchForPeriod } from './period';

const NOW = Date.parse('2026-12-14T08:00:00Z'); // 12:00 in Liwa
const q = (s: string) => new URLSearchParams(s);

describe('Reports period in the URL', () => {
  it('defaults to the last 30 days', () => {
    const { period, invalid } = periodFromSearch(q(''), NOW);
    expect(invalid).toBe(false);
    expect(period.preset).toBe('30d');
    expect(period.fromDate).toBe('2026-11-15');
    expect(period.toDate).toBe('2026-12-14');
    expect(period.from).toBe('2026-11-15T00:00:00+04:00');
    expect(period.to).toBe('2026-12-15T00:00:00+04:00');
  });

  it('reads presets', () => {
    expect(periodFromSearch(q('p=7d'), NOW).period.fromDate).toBe('2026-12-08');
    const month = periodFromSearch(q('p=month'), NOW).period;
    expect([month.fromDate, month.toDate]).toEqual(['2026-12-01', '2026-12-31']);
    expect(month.to).toBe('2027-01-01T00:00:00+04:00');
    expect(periodFromSearch(q('p=today'), NOW).period.from).toBe('2026-12-14T00:00:00+04:00');
  });

  it('reads custom ranges, end day included', () => {
    const { period, invalid } = periodFromSearch(q('from=2026-12-01&to=2026-12-14'), NOW);
    expect(invalid).toBe(false);
    expect(period.preset).toBe('custom');
    expect(period.to).toBe('2026-12-15T00:00:00+04:00');
  });

  it('falls back on invalid input', () => {
    expect(periodFromSearch(q('p=year'), NOW).invalid).toBe(true);
    expect(periodFromSearch(q('from=2026-12-14&to=2026-12-01'), NOW).invalid).toBe(true);
    expect(periodFromSearch(q('from=2024-01-01&to=2026-12-01'), NOW).invalid).toBe(true);
    expect(periodFromSearch(q('from=2026-12-01'), NOW).period.preset).toBe('30d');
  });

  it('writes the URL back', () => {
    expect(searchForPeriod({ preset: '7d', fromDate: '', toDate: '' })).toBe('?p=7d');
    expect(searchForPeriod({ preset: 'custom', fromDate: '2026-12-01', toDate: '2026-12-14' })).toBe('?from=2026-12-01&to=2026-12-14');
  });
});
