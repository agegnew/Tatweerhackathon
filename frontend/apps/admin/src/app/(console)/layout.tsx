'use client';

import type { ReactNode } from 'react';
import { ConsoleGate } from '@/core/shell/console-gate';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <ConsoleGate>{children}</ConsoleGate>;
}
