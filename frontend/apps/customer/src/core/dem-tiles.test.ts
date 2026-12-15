import { describe, expect, it } from 'vitest';
import { DEM_UPSTREAM, demTarget } from './dem-tiles';

describe('demTarget', () => {
  it('serves Liwa tiles from this origin', () => {
    // Zoom 12 tile over Liwa oasis (53.77 E, 23.1 N).
    expect(demTarget('12', '2659', '1777')).toEqual({ kind: 'serve', upstream: `${DEM_UPSTREAM}/12/2659/1777.png`, key: '12/2659/1777' });
  });

  it('serves every low-zoom tile', () => {
    expect(demTarget('3', '0', '0').kind).toBe('serve');
  });

  it('sends tiles far from the region straight to the source', () => {
    // Zoom 12 tile over London.
    expect(demTarget('12', '2047', '1362')).toEqual({ kind: 'redirect', upstream: `${DEM_UPSTREAM}/12/2047/1362.png` });
  });

  it('refuses zooms deeper than the data and malformed paths', () => {
    expect(demTarget('13', '5318', '3514').kind).toBe('invalid');
    expect(demTarget('12', '4096', '0').kind).toBe('invalid');
    expect(demTarget('12', '2659', '1757.png').kind).toBe('invalid');
    expect(demTarget('12', '-1', '3').kind).toBe('invalid');
  });
});
