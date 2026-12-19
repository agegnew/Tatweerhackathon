/**
 * Transactional (operational) in-app notices for domain events (12-API §8, guide §4 payloads). They carry no
 * marketing content (02-FEATURES §5) and need no marketing consent. Text is rendered once, in the recipient's
 * locale, when the notice is created.
 */
export interface TransactionalContent {
  title: string;
  body: string;
  actionPath?: string;
}

interface RenderContext {
  payload: Record<string, unknown>;
  ar: boolean;
  businessName: string | null;
}

export interface TransactionalTemplate {
  /** Payload field identifying the subject of the notice (dedupe: one per type/subject/recipient). */
  subjectField: string;
  render(ctx: RenderContext): TransactionalContent;
}

function aed(minor: unknown): string {
  return typeof minor === 'number' && Number.isFinite(minor) ? (minor / 100).toFixed(2) : '—';
}

function merchant(ctx: RenderContext): string {
  return ctx.businessName ?? (ctx.ar ? 'تاجر في ليوا' : 'a Liwa merchant');
}

function idPath(prefix: string, id: unknown): string | undefined {
  return typeof id === 'string' ? `${prefix}/${id}` : undefined;
}

/**
 * Paths are app routes, not API routes: customer pages live at the site root, merchant pages under the business app
 * (`/business/{businessId}/…`, its own basePath). Links are only emitted to routes an app really serves.
 */
function businessAppPath(businessId: unknown, section: string, id: unknown): string | undefined {
  return typeof businessId === 'string' && typeof id === 'string' ? `/business/${businessId}/${section}/${id}` : undefined;
}

export const TRANSACTIONAL_TEMPLATES: Record<string, TransactionalTemplate> = {
  'order.confirmed': {
    subjectField: 'orderId',
    render: (c) => ({
      title: c.ar ? 'تم تأكيد الطلب' : 'Order confirmed',
      body: c.ar
        ? `تم تأكيد طلبك من ${merchant(c)}. الإجمالي ${aed(c.payload.totalMinor)} درهم.`
        : `Your order from ${merchant(c)} is confirmed. Total AED ${aed(c.payload.totalMinor)}.`,
      actionPath: idPath('/orders', c.payload.orderId),
    }),
  },
  'order.completed': {
    subjectField: 'orderId',
    render: (c) => ({
      title: c.ar ? 'اكتمل الطلب' : 'Order completed',
      body: c.ar
        ? `اكتمل طلبك من ${merchant(c)}. الإجمالي ${aed(c.payload.totalMinor)} درهم.`
        : `Your order from ${merchant(c)} is complete. Total AED ${aed(c.payload.totalMinor)}.`,
      actionPath: idPath('/orders', c.payload.orderId),
    }),
  },
  'refund.succeeded': {
    subjectField: 'refundId',
    render: (c) => ({
      title: c.ar ? 'تم الاسترداد' : 'Refund completed',
      body: c.ar
        ? `تم استرداد ${aed(c.payload.amountMinor)} درهم من ${merchant(c)} إلى وسيلة الدفع الأصلية.`
        : `A refund of AED ${aed(c.payload.amountMinor)} from ${merchant(c)} was completed to your original payment method.`,
      actionPath: idPath('/orders', c.payload.orderId),
    }),
  },
  'passport.stamp.awarded': {
    subjectField: 'stampId',
    render: (c) => ({
      title: c.ar ? 'ختم جديد في جوازك' : 'New passport stamp',
      body: c.ar ? `حصلت على ختم من ${merchant(c)}.` : `You earned a passport stamp from ${merchant(c)}.`,
      actionPath: idPath('/passport/stamps', c.payload.stampId),
    }),
  },
  'reward.granted': {
    subjectField: 'rewardGrantId',
    render: (c) => ({
      title: c.ar ? 'مكافأة جديدة' : 'Reward unlocked',
      body: c.ar ? `حصلت على مكافأة جديدة من ${merchant(c)}.` : `You received a new reward from ${merchant(c)}.`,
      actionPath: '/rewards',
    }),
  },
  'reward.redeemed': {
    subjectField: 'rewardGrantId',
    render: (c) => ({
      title: c.ar ? 'تم استخدام المكافأة' : 'Reward redeemed',
      body: c.ar ? `تم استخدام مكافأتك لدى ${merchant(c)}.` : `Your reward was redeemed at ${merchant(c)}.`,
      actionPath: '/rewards',
    }),
  },
  'privacy.export.ready': {
    subjectField: 'privacyRequestId',
    render: (c) => ({
      title: c.ar ? 'نسخة بياناتك جاهزة' : 'Your data export is ready',
      body: c.ar
        ? 'يمكنك تنزيل نسخة بياناتك الشخصية لفترة محدودة. سيُطلب منك تأكيد هويتك.'
        : 'You can download a copy of your personal data for a limited time. You will be asked to confirm it is you.',
      actionPath: '/account#privacy',
    }),
  },
  'reward.revoked': {
    subjectField: 'rewardGrantId',
    render: (c) => ({
      title: c.ar ? 'تم سحب المكافأة' : 'Reward withdrawn',
      body: c.ar
        ? `تم سحب مكافأة من ${merchant(c)} وفق شروطها. راجع المكافآت للتفاصيل.`
        : `A reward from ${merchant(c)} was withdrawn under its terms. See your rewards for details.`,
      actionPath: '/rewards',
    }),
  },
  'campaign.participation.invited': {
    subjectField: 'participationId',
    render: (c) => ({
      title: c.ar ? 'دعوة إلى حملة مجتمعية' : 'Community campaign invitation',
      body: c.ar
        ? `تمت دعوة ${merchant(c)} إلى حملة مجتمعية. راجع الشروط بدقة؛ لا يوجد أي التزام قبل قبول عضو مخوّل.`
        : `${merchant(c)} was invited to a community campaign. Review the exact terms; nothing is committed until an authorized member accepts.`,
      actionPath: businessAppPath(c.payload.businessId, 'campaigns', c.payload.participationId),
    }),
  },
  // A7: first merchant reply to a visitor's review (edits of the reply do not notify again). Recipient: `userId` = reviewer.
  'review.replied': {
    subjectField: 'reviewId',
    render: (c) => ({
      title: c.ar ? `ردّ ${merchant(c)} على تقييمك` : `${merchant(c)} replied to your review`,
      body: c.ar ? 'افتح صفحة المتجر لقراءة الرد.' : 'Open the shop page to read the reply.',
      actionPath: typeof c.payload.businessId === 'string' ? `/businesses/${c.payload.businessId}#reviews` : undefined,
    }),
  },
  // After Liwa bookings (0660). Recipient: `userId` = the visitor who booked.
  'season.booking.ready': {
    subjectField: 'bookingId',
    render: (c) => {
      const path = idPath('/bookings', c.payload.bookingId);
      const day = typeof c.payload.pickedOn === 'string' ? c.payload.pickedOn : '';
      switch (c.payload.kind) {
        case 'BISHARA':
          return {
            title: c.ar ? 'البشارة جاهزة' : 'Bishara is ready',
            body: c.ar
              ? `قطف ${merchant(c)} أول رطب الموسم${day ? ` في ${day}` : ''}. تصل السلال غداً.`
              : `${merchant(c)} picked the first rutab${day ? ` on ${day}` : ''}. Baskets go out tomorrow.`,
            actionPath: path,
          };
        case 'TANBEET':
          return {
            title: c.ar ? 'عدّة التنبيت في الطريق' : 'Your Tanbeet kit is on its way',
            body: c.ar ? `طلع طازج من ${merchant(c)}. لقّح نخلتك خلال ٣ أيام.` : `Fresh spathes from ${merchant(c)}. Pollinate within 3 days.`,
            actionPath: path,
          };
        case 'CHAMPION':
          return {
            title: c.ar ? 'تمور الأبطال جاهزة' : 'Your champion dates are ready',
            body: c.ar ? `حجزك من ${merchant(c)} جاهز للتوصيل.` : `Your booking from ${merchant(c)} is ready to deliver.`,
            actionPath: path,
          };
        default:
          return {
            title: c.ar ? 'قطعتك جاهزة' : 'Your piece is ready',
            body: c.ar ? `أنهت ${merchant(c)} طلبك.` : `${merchant(c)} finished your order.`,
            actionPath: path,
          };
      }
    },
  },
  'season.booking.accepted': {
    subjectField: 'bookingId',
    render: (c) => ({
      title: c.ar ? 'تم قبول طلبك' : 'Your order is accepted',
      body: c.ar
        ? `بدأت ${merchant(c)} العمل${typeof c.payload.dueDate === 'string' ? `. موعد التسليم ${c.payload.dueDate}` : ''}.`
        : `${merchant(c)} has started${typeof c.payload.dueDate === 'string' ? `. Due ${c.payload.dueDate}` : ''}.`,
      actionPath: idPath('/bookings', c.payload.bookingId),
    }),
  },
  'season.booking.progress': {
    subjectField: 'bookingId',
    render: (c) => ({
      title: c.ar ? 'في منتصف الطريق' : 'Halfway there',
      body: c.ar ? `أرسلت ${merchant(c)} صورة لقطعتك.` : `${merchant(c)} shared a photo of your piece.`,
      actionPath: idPath('/bookings', c.payload.bookingId),
    }),
  },
  'season.booking.delivered': {
    subjectField: 'bookingId',
    render: (c) => ({
      title: c.ar ? 'تم التوصيل' : 'Delivered',
      body: c.ar ? `تم توصيل حجزك من ${merchant(c)}.` : `Your booking from ${merchant(c)} was delivered.`,
      actionPath: idPath('/bookings', c.payload.bookingId),
    }),
  },
  'season.booking.declined': {
    subjectField: 'bookingId',
    render: (c) => ({
      title: c.ar ? 'تعذّر قبول الطلب' : 'Order declined',
      body: c.ar
        ? `لا تستطيع ${merchant(c)} تنفيذه. أُعيد العربون ${aed(c.payload.refundedMinor)} درهم.`
        : `${merchant(c)} can’t take it. Your deposit of AED ${aed(c.payload.refundedMinor)} was refunded.`,
      actionPath: idPath('/bookings', c.payload.bookingId),
    }),
  },
};

export const TRANSACTIONAL_EVENT_TYPES = Object.keys(TRANSACTIONAL_TEMPLATES);
