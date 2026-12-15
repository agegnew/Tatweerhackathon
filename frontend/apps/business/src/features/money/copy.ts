import { defineMessages } from '@liwa/i18n';

// Shared money words for Campaigns, Money (settlements) and Reports (biz-money §9).
export const moneyCopy = defineMessages({
  en: {
    sim: {
      badge: 'Simulated',
      title: 'Simulated: no real money moves in this demo.',
    },
    settlement: {
      PENDING: 'Waiting for the box to finish',
      ELIGIBLE: 'Ready for release',
      HELD: 'On hold',
      SIMULATED_PAID: 'Released (simulated)',
      REVERSED: 'Reversed, nothing to pay',
    },
    settlementShort: {
      PENDING: 'Waiting',
      ELIGIBLE: 'Ready',
      HELD: 'On hold',
      SIMULATED_PAID: 'Released',
      REVERSED: 'Reversed',
    },
    hold: {
      REFUND_PENDING: 'a refund is in progress',
      DISPUTED: 'the payment is disputed',
      CANCELLED: 'your part of the box was cancelled',
      CHECKING: 'the community team is checking this box',
    },
    channel: {
      IN_STORE: 'At the stall',
      ONLINE: 'Online',
      BOX: 'Liwa Box',
      VISIT: 'Visits',
      EXPERIENCE: 'Experiences',
      ALL: 'All',
    },
    assurance: {
      MERCHANT_CONFIRMED: 'Confirmed by the shop',
      PROVIDER_VERIFIED: 'Verified by the payment provider',
      SIMULATED: 'Simulated',
      RECORDED: 'Recorded',
      ALL: 'All',
    },
    mode: {
      HUB_PICKUP: 'Hub pickup',
      HUB_DELIVERY: 'Hub delivery',
      SPLIT_SHIPPING: 'You ship your items yourself',
    },
    offline: "You're offline. Answers need a connection.",
    orderShort: 'Order …{id}',
  },
  ar: {
    sim: {
      badge: 'محاكاة',
      title: 'محاكاة: لا تتحرك أموال حقيقية في هذا العرض.',
    },
    settlement: {
      PENDING: 'بانتظار اكتمال الصندوق',
      ELIGIBLE: 'جاهزة للصرف',
      HELD: 'معلّقة',
      SIMULATED_PAID: 'صُرفت (محاكاة)',
      REVERSED: 'أُلغيت، لا يوجد مستحق',
    },
    settlementShort: {
      PENDING: 'بالانتظار',
      ELIGIBLE: 'جاهزة',
      HELD: 'معلّقة',
      SIMULATED_PAID: 'مصروفة',
      REVERSED: 'ملغاة',
    },
    hold: {
      REFUND_PENDING: 'يوجد استرداد قيد التنفيذ',
      DISPUTED: 'الدفعة محل اعتراض',
      CANCELLED: 'أُلغي جزؤك من الصندوق',
      CHECKING: 'فريق المجتمع يراجع هذا الصندوق',
    },
    channel: {
      IN_STORE: 'في المتجر',
      ONLINE: 'عبر الإنترنت',
      BOX: 'صندوق ليوا',
      VISIT: 'زيارات',
      EXPERIENCE: 'تجارب',
      ALL: 'الكل',
    },
    assurance: {
      MERCHANT_CONFIRMED: 'مؤكد من المتجر',
      PROVIDER_VERIFIED: 'موثّق من مزود الدفع',
      SIMULATED: 'محاكاة',
      RECORDED: 'مسجّل',
      ALL: 'الكل',
    },
    mode: {
      HUB_PICKUP: 'استلام من المركز',
      HUB_DELIVERY: 'توصيل من المركز',
      SPLIT_SHIPPING: 'تشحن منتجاتك بنفسك',
    },
    offline: 'أنت غير متصل. الرد يحتاج إلى اتصال.',
    orderShort: 'طلب …{id}',
  },
});
