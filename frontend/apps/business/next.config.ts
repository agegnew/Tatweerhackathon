import type { NextConfig } from 'next';

// Server-only: where the NestJS API listens. Never expose it with a NEXT_PUBLIC_ prefix.
const apiOrigin = process.env.LIWA_API_ORIGIN ?? 'http://127.0.0.1:4000';
// Local development only: the visitor app serves /photos and the other shared public files of the origin.
const customerOrigin = process.env.LIWA_CUSTOMER_ORIGIN ?? 'http://127.0.0.1:3000';

const nextConfig: NextConfig = {
  // The merchant app lives under /business on the shared origin (the edge proxy routes `/business` and `/business/*`
  // here). Next adds the prefix to <Link>, router.push and its assets; fetch('/v1/…') and plain <a href> stay absolute.
  basePath: '/business',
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
  // Behind the edge proxy /v1, /health and /photos never reach this app; these keep `next dev` (:3001) working.
  // `basePath: false`: they live OUTSIDE /business (without it Next would only match /business/v1/...).
  // It only forwards requests; prices, payments and permissions are decided by the backend.
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*`, basePath: false },
      { source: '/health/:path*', destination: `${apiOrigin}/health/:path*`, basePath: false },
      { source: '/photos/:path*', destination: `${customerOrigin}/photos/:path*`, basePath: false },
    ];
  },
  async headers() {
    return [
      {
        // Merchant screens hold private business data: never framed by another site, no referrer to outside links.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
      {
        // The map worker (copied by scripts/copy-map-worker.mjs) is a module script served from this app.
        source: '/vendor/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ];
  },
};

export default nextConfig;
