import type { ReactNode } from 'react';
import { SiteShell } from '@/core/ui/site-shell';

// The app layer composes features into the shell's slots (core/ui/site-shell.tsx must not import features).
// Integrator composition points (import through each feature's index.ts):
//   - cust-ai Ask Liwa: wrap the shell in <GuideProvider> (it must not call useSession), then
//       topbarActions={<AskLiwaLauncher variant="topbar" />}
//       overlay={<><AskLiwaLauncher variant="floating" /><GuidePanel /></>}
//     from '@/features/guide'.
//   - cust-social notifications: topbarEndActions={<NotificationsBell />} from '@/features/notifications'.
// The offline banner (platform-fe) is rendered by the shell itself, above the top bar.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <SiteShell
      topbarActions={null /* COMPOSE: <AskLiwaLauncher variant="topbar" /> */}
      topbarEndActions={null /* COMPOSE: <NotificationsBell /> */}
      overlay={null /* COMPOSE: <><AskLiwaLauncher variant="floating" /><GuidePanel /></> */}
    >
      {children}
    </SiteShell>
  );
}
