import { MAX_REPORT_DAYS, ReportQuery } from './report-window';

describe('ReportQuery (BE-034 report window)', () => {
  it('parses ISO instants with an offset into dates', () => {
    const w = ReportQuery.parse({ from: '2026-12-01T00:00:00+04:00', to: '2026-12-08T00:00:00+04:00' });
    expect(w.from.toISOString()).toBe('2026-11-30T20:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-12-07T20:00:00.000Z');
  });

  it('rejects a window whose end is not after its start', () => {
    expect(ReportQuery.safeParse({ from: '2026-12-02T00:00:00Z', to: '2026-12-02T00:00:00Z' }).success).toBe(false);
    expect(ReportQuery.safeParse({ from: '2026-12-03T00:00:00Z', to: '2026-12-02T00:00:00Z' }).success).toBe(false);
  });

  it(`accepts exactly ${MAX_REPORT_DAYS} days and rejects anything longer`, () => {
    expect(ReportQuery.safeParse({ from: '2025-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' }).success).toBe(true);
    expect(ReportQuery.safeParse({ from: '2025-01-01T00:00:00Z', to: '2026-01-02T00:00:01Z' }).success).toBe(false);
  });

  it('rejects plain dates, a missing bound and unknown parameters', () => {
    expect(ReportQuery.safeParse({ from: '2026-12-01', to: '2026-12-02' }).success).toBe(false);
    expect(ReportQuery.safeParse({ from: '2026-12-01T00:00:00Z' }).success).toBe(false);
    expect(ReportQuery.safeParse({ from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z', businessId: 'x' }).success).toBe(false);
  });
});
