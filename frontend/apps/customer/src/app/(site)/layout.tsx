import type { ReactNode } from 'react';
import { SiteShell } from '@/core/ui/site-shell';
import { AskLiwa, AskLiwaLauncher, GuideProvider } from '@/features/guide';
import { NotificationsBell } from '@/features/notifications';

// The app layer composes features into the shell's slots (core/ui/site-shell.tsx must not import features).
// Ask Liwa: GuideProvider wraps the shell (it never calls useSession); the topbar launcher on desktop, and AskLiwa
// (phone launcher + the guide sheet) as the overlay. Notifications bell: desktop top bar.
// The offline banner (platform-fe) is rendered by the shell itself, above the top bar.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <GuideProvider>
      <SiteShell topbarActions={<AskLiwaLauncher variant="topbar" />} topbarEndActions={<NotificationsBell />} overlay={<AskLiwa />}>
        {children}
      </SiteShell>
    </GuideProvider>
  );
}
