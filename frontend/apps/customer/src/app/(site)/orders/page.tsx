import type { Metadata } from 'next';
import { OrdersPage } from '@/features/orders';

export const metadata: Metadata = { title: 'Your orders on Liwa' };

export default function Page() {
  return <OrdersPage />;
}
