import type { MetadataRoute } from 'next';

// Web app manifest (FE-040), served at /manifest.webmanifest and linked automatically. Installing is optional: the
// browser's own install UI is enough (no custom install banner).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Liwa — family businesses of Liwa',
    short_name: 'Liwa',
    description: 'Discover family businesses in Liwa, pay at the stall and collect passport stamps.',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    background_color: '#f2f2ef',
    theme_color: '#f2f2ef',
    lang: 'en',
    dir: 'auto',
    categories: ['travel', 'shopping'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Passport', short_name: 'Passport', url: '/passport', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Orders', short_name: 'Orders', url: '/orders', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Plan my day', short_name: 'Plan', url: '/plan', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
