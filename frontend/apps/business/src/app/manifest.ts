import type { MetadataRoute } from 'next';

// Web app manifest of the merchant app (rulings §5: installable, standalone, scoped to its basePath). Next serves it at
// /business/manifest.webmanifest and links it from every page, but it does NOT prefix the URLs inside it with the
// basePath: every path below is written in full.
//
// Scope is '/business' (no trailing slash) on purpose:
// - the app's root page lives at '/business' (Next 308-redirects '/business/' to '/business' when trailingSlash is off),
//   so a '/business/' scope would leave the root (the business picker) outside the app;
// - and a start_url outside the scope makes browsers drop the scope and fall back to '/', which would claim the
//   visitor app too.
// The prefix also matches the visitor app's public store pages (/businesses/…): links to them open in a new tab.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/business',
    name: 'Liwa Business',
    short_name: 'Liwa Biz',
    description: 'Sell, manage orders and grow your family business on Liwa.',
    start_url: '/business',
    scope: '/business',
    display: 'standalone',
    background_color: '#f2f2ef',
    theme_color: '#f2f2ef',
    lang: 'en',
    dir: 'auto',
    categories: ['business', 'shopping'],
    icons: [
      { src: '/business/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/business/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/business/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
