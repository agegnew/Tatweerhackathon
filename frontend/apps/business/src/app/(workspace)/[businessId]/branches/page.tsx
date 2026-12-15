import type { Metadata } from 'next';
import { BranchesPage } from '@/features/branches';

export const metadata: Metadata = { title: 'Locations' };

export default function Page() {
  return <BranchesPage />;
}
