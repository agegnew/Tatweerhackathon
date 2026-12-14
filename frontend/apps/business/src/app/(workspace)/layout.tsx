import type { ReactNode } from 'react';
import { RequireSession } from '@/core/shell/require-session';

// Everything in this group needs a signed-in person (picker, onboarding, every business workspace).
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <RequireSession>{children}</RequireSession>;
}
