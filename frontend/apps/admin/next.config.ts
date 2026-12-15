import type { NextConfig } from 'next';

// Server-only: where the NestJS API listens. Never expose it with a NEXT_PUBLIC_ prefix.
const apiOrigin = process.env.LIWA_API_ORIGIN ?? 'http://127.0.0.1:4000';
// Local development only: the visitor app serves /photos and the other shared public files of the origin.
const customerOrigin = process.env.LIWA_CUSTOMER_ORIGIN ?? 'http://127.0.0.1:3000';

const nextConfig: NextConfig = {
  // The region admin lives under /admin on the shared origin (the edge proxy routes `/admin` and `/admin/*` here).
  // next/link, router.push and redirect() add it; fetch('/v1/…'), <a href> and window.location do not.
  basePath: '/admin',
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
  // Behind the edge proxy /v1, /health and /photos never reach this app; these keep `next dev` (:3002) on the same
  // same-origin paths as production. `basePath: false`: they live OUTSIDE /admin (without it Next would only match
  // /admin/v1/...). They only forward requests; permissions, prices and payments are decided by the backend.
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*`, basePath: false },
      { source: '/health/:path*', destination: `${apiOrigin}/health/:path*`, basePath: false },
      { source: '/photos/:path*', destination: `${customerOrigin}/photos/:path*`, basePath: false },
    ];
  },
  // Admin pages show region-private work queues: never framed, never indexed, no referrer to other sites (the private
  // evidence links are bearer URLs), and never stored by a shared cache.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
    ];
  },
};

export default nextConfig;
