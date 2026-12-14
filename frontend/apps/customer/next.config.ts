import type { NextConfig } from 'next';

// Server-only: where the NestJS API listens. Never expose it with a NEXT_PUBLIC_ prefix.
const apiOrigin = process.env.LIWA_API_ORIGIN ?? 'http://127.0.0.1:4000';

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
  // Same-origin API proxy (09-SYSTEM-ARCHITECTURE §2): /api/v1/* -> backend /v1/*.
  // It only forwards requests; prices, payments and stamps are decided by the backend.
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
      // Behind the edge proxy /v1 and /health never reach Next; these keep `next dev` on the same paths.
      { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
      { source: '/health/:path*', destination: `${apiOrigin}/health/:path*` },
    ];
  },
};

export default nextConfig;
