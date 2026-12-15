import type { NextConfig } from 'next';

// Server-only: where the NestJS API listens. Never expose it with a NEXT_PUBLIC_ prefix.
const apiOrigin = process.env.LIWA_API_ORIGIN ?? 'http://127.0.0.1:4000';

// `next dev` only: the merchant (:3001, basePath /business) and region admin (:3002, basePath /admin) dev servers, so
// one local origin serves all three apps the way the edge proxy does on the server, where /business and /admin never
// reach this app. NODE_ENV is 'production' during `next build`, so these are not in the image.
// `:path+` plus a separate exact entry: `:path*` with zero segments can produce `/business/`, which the basePath app
// redirects to `/business`, looping back through this rewrite. The target app must be running (otherwise 500).
const businessOrigin = process.env.LIWA_BUSINESS_ORIGIN ?? 'http://127.0.0.1:3001';
const adminOrigin = process.env.LIWA_ADMIN_ORIGIN ?? 'http://127.0.0.1:3002';
const devApps =
  process.env.NODE_ENV === 'development'
    ? [
        { source: '/business', destination: `${businessOrigin}/business` },
        { source: '/business/:path+', destination: `${businessOrigin}/business/:path+` },
        { source: '/admin', destination: `${adminOrigin}/admin` },
        { source: '/admin/:path+', destination: `${adminOrigin}/admin/:path+` },
      ]
    : [];

const nextConfig: NextConfig = {
  // Next 16 caching model; both become the default in the next major release.
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Shared workspace packages ship TypeScript source.
  transpilePackages: ['@liwa/api-client', '@liwa/i18n', '@liwa/types', '@liwa/ui', '@liwa/utils'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  experimental: {
    // Next's rewrite proxy cuts requests at 30 s by default. A Liwa guide answer (Ask Liwa, Plan my day) can take up
    // to 75 s on the server, so allow 95 s wherever a rewrite carries it (`next dev`, the /api/v1 proxy). Through the
    // edge proxy /v1 goes straight to the API and is unaffected.
    proxyTimeout: 95_000,
  },
  // Same-origin API proxy (09-SYSTEM-ARCHITECTURE §2): /api/v1/* -> backend /v1/*.
  // It only forwards requests; prices, payments and stamps are decided by the backend.
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
      // Behind the edge proxy /v1 and /health never reach Next; these keep `next dev` on the same paths.
      { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
      { source: '/health/:path*', destination: `${apiOrigin}/health/:path*` },
      ...devApps,
    ];
  },
  // Links the backend generated before the apps had these routes. Old notifications keep their text, so these stay.
  // Temporary (307): the app routes may still move. /passport/stamps/<id> is NOT redirected: it is a real page.
  async redirects() {
    return [
      // Merchant campaign invitations (the old link has no shop id): the business app home.
      { source: '/merchant/:path*', destination: '/business', permanent: false },
      // Team invitations: accepted in the business app.
      { source: '/invitations/:token', destination: '/business/invite/:token', permanent: false },
      // Privacy export or deletion notices: "Your data" lives on the account page.
      { source: '/settings/privacy/:path*', destination: '/account', permanent: false },
      // The docs' route names for events (regional newsletter links) and Live Liwa.
      { source: '/return', destination: '/events', permanent: false },
      { source: '/live', destination: '/feed', permanent: false },
    ];
  },
  async headers() {
    // Files in public/ default to `max-age=0`, so every visit asked again for every photo. Photos and icons change only
    // with a deploy (a day of reuse, then refreshed in the background); the map worker's URL carries its version.
    const photos = 'public, max-age=86400, stale-while-revalidate=604800';
    return [
      { source: '/photos/:path*', headers: [{ key: 'Cache-Control', value: photos }] },
      { source: '/box/:path*', headers: [{ key: 'Cache-Control', value: photos }] },
      { source: '/icons/:path*', headers: [{ key: 'Cache-Control', value: photos }] },
      { source: '/vendor/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      {
        // The service worker (public/sw.js): never served from a cache, so a fix reaches phones on the next visit.
        // Scope `/` (the whole origin); the worker itself leaves /business, /admin and /v1 to the network.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, max-age=0, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

export default nextConfig;
