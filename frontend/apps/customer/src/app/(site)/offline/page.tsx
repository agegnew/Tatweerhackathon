import type { Metadata } from 'next';
import { OfflineView } from './offline-view';

// FE-040 S1. Precached by public/sw.js and shown when a page cannot be loaded because there is no network.
// Static: no personal data, no request-time APIs.
export const metadata: Metadata = { title: "You're offline", robots: { index: false } };

export default function Page() {
  return <OfflineView />;
}
