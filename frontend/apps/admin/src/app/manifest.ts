import type { MetadataRoute } from 'next';

// Web app manifest (_rulings §5 "Installable PWA"), served at /admin/manifest.webmanifest and linked automatically.
// Manifest URLs do not get the basePath added, so every path here starts with /admin. The scope is "/admin" (no
// trailing slash) so the app root itself is inside it; the visitor app's scope "/" stays separate.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/admin',
    name: 'Liwa Admin',
    short_name: 'Liwa Admin',
    description: 'Region admin for Liwa: verify businesses, handle reports, publish events and challenges.',
    start_url: '/admin',
    scope: '/admin',
    display: 'standalone',
    background_color: '#f2f2ef',
    theme_color: '#f2f2ef',
    lang: 'en',
    dir: 'auto',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/admin/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/admin/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/admin/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
