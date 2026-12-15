import { demTarget, demTile } from '@/core/dem-tiles';

// Elevation tile z/x/y for the 3D map (see src/core/dem-tiles.ts). Tiles never change: a year in the browser.
export async function GET(_request: Request, { params }: { params: Promise<{ z: string; x: string; y: string }> }) {
  const { z, x, y } = await params;
  const target = demTarget(z, x, y);
  if (target.kind === 'invalid') return new Response(null, { status: 404 });
  if (target.kind === 'redirect') return Response.redirect(target.upstream, 307);
  const { tile, hit } = await demTile(target.key, target.upstream);
  if (!tile) return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  return new Response(tile, {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Liwa-Tile-Cache': hit ? 'hit' : 'miss',
    },
  });
}
