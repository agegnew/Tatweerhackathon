import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PostsPage, PostsPageSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'Live Liwa' };

export default function Page() {
  return (
    <Suspense fallback={<PostsPageSkeleton />}>
      <PostsPage />
    </Suspense>
  );
}
