'use client';

// The order detail (biz-sell) with the Liwa Box panel (biz-money) composed under the lines for BOX orders: "Refund
// the missing item" opens the refund sheet with that line chosen, "Cancel your part" opens the cancel confirmation.
import { use } from 'react';
import { BoxChildPanel } from '@/features/campaigns';
import { OrderDetailPage, type OrderDetailSlots } from '@/features/orders';

const slots: OrderDetailSlots = {
  afterLines: ({ order, businessId, openRefund, openCancel }) =>
    order.channel === 'BOX' ? <BoxChildPanel order={order} businessId={businessId} onRefundLine={openRefund} onCancelPart={openCancel} /> : null,
};

export function OrderRoute({ params }: { params: Promise<{ businessId: string; orderId: string }> }) {
  const { orderId } = use(params);
  return <OrderDetailPage orderId={orderId} slots={slots} />;
}
