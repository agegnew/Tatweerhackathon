import type { ReactNode } from 'react';
import { BusinessWorkspace } from '@/core/shell/business-shell';

// One business: membership check, business + branches, the shell and the section guard. The client part is keyed by
// the business id, so switching business never shows data from the previous one.
export default function BusinessLayout({ children, params }: { children: ReactNode; params: Promise<{ businessId: string }> }) {
  return <BusinessWorkspace params={params}>{children}</BusinessWorkspace>;
}
