'use client';

// Admin wording for enum values (admin-ops Appendix A.2), shared by several sections. Tones come from @liwa/ui.
// Unknown codes fall back to the raw code in sentence case, never to an empty label.
import { useMemo } from 'react';
import { defineMessages, lookup, useLocale, useT } from '@liwa/i18n';

export const domainCopy = defineMessages({
  en: {
    category: {
      DATES_AND_HONEY: 'Dates & honey',
      COFFEE_ROASTERY: 'Coffee & spices',
      CRAFTS_AND_WEAVING: 'Crafts & weaving',
      HERITAGE_POTTERY_AND_PRINTS: 'Heritage pottery & prints',
      PERFUME_AND_OUD: 'Perfume & oud',
      HOME_FOOD_AND_SWEETS: 'Home food & sweets',
      FARM_PRODUCE: 'Farm produce',
      SOAP_AND_CARE: 'Soap & natural care',
      EXPERIENCES_AND_TOURS: 'Experiences & tours',
      OTHER: 'Other',
    },
    business: {
      DRAFT: 'Draft',
      PENDING_REVIEW: 'Waiting for review',
      VERIFIED: 'Verified',
      REJECTED: 'Not approved',
      SUSPENDED: 'Suspended',
      ARCHIVED: 'Archived',
    },
    verification: {
      SUBMITTED: 'Waiting for review',
      APPROVED: 'Approved',
      REJECTED: 'Not approved',
      NEEDS_INFORMATION: 'Changes requested',
    },
    reportStatus: { OPEN: 'New', APPEALED: 'Appealed', ACTIONED: 'Hidden', DISMISSED: 'No action needed', REVIEWED: 'Shown again' },
    reportType: { BUSINESS: 'Business', PRODUCT: 'Product', POST: 'Post', REVIEW: 'Review', EVENT: 'Event' },
    helpStatus: { OPEN: 'New', IN_PROGRESS: 'In progress', WAITING: 'Waiting for reply', RESOLVED: 'Resolved', CLOSED: 'Closed' },
    helpKind: {
      ORDER_ITEMS: 'Missing or wrong item',
      PAYMENT_OR_REFUND: 'Payment or refund',
      BUSINESS_STATUS: 'Business account',
      OTHER: 'Something else',
    },
    eventStatus: { DRAFT: 'Draft', PUBLISHED: 'Published', CANCELLED: 'Cancelled', ENDED: 'Over' },
    challengeStatus: { DRAFT: 'Draft', PUBLISHED: 'Live', PAUSED: 'Paused', ENDED: 'Ended' },
    stampKind: { PURCHASE: 'Purchases', VISIT: 'Visits', EXPERIENCE: 'Activities' },
    assurance: {
      MERCHANT_CONFIRMED: 'Confirmed by the merchant (cash or card machine)',
      PROVIDER_VERIFIED: 'Verified by the payment provider',
      SIMULATED: 'Demo payments (simulator)',
    },
    branchKind: { PERMANENT: 'Permanent shop', TEMPORARY: 'Temporary stall', PICKUP: 'Pickup point' },
    branchStatus: { ACTIVE: 'Shown to visitors', HIDDEN: 'Hidden', CLOSED: 'Closed for good' },
  },
  ar: {
    category: {
      DATES_AND_HONEY: 'تمور وعسل',
      COFFEE_ROASTERY: 'قهوة وبهارات',
      CRAFTS_AND_WEAVING: 'حِرف وسدو',
      HERITAGE_POTTERY_AND_PRINTS: 'فخار ومطبوعات تراثية',
      PERFUME_AND_OUD: 'عطور وعود',
      HOME_FOOD_AND_SWEETS: 'أطعمة منزلية وحلويات',
      FARM_PRODUCE: 'منتجات المزارع',
      SOAP_AND_CARE: 'صابون وعناية طبيعية',
      EXPERIENCES_AND_TOURS: 'تجارب وجولات',
      OTHER: 'أخرى',
    },
    business: {
      DRAFT: 'مسودة',
      PENDING_REVIEW: 'بانتظار المراجعة',
      VERIFIED: 'موثّق',
      REJECTED: 'لم تتم الموافقة',
      SUSPENDED: 'موقوف مؤقتًا',
      ARCHIVED: 'مؤرشف',
    },
    verification: {
      SUBMITTED: 'بانتظار المراجعة',
      APPROVED: 'تمت الموافقة',
      REJECTED: 'مرفوض',
      NEEDS_INFORMATION: 'مطلوب تعديلات',
    },
    reportStatus: { OPEN: 'جديد', APPEALED: 'معترض عليه', ACTIONED: 'مخفي', DISMISSED: 'لا يلزم إجراء', REVIEWED: 'أعيد إظهاره' },
    reportType: { BUSINESS: 'نشاط تجاري', PRODUCT: 'منتج', POST: 'منشور', REVIEW: 'تقييم', EVENT: 'فعالية' },
    helpStatus: { OPEN: 'جديد', IN_PROGRESS: 'قيد المعالجة', WAITING: 'بانتظار الرد', RESOLVED: 'تم الحل', CLOSED: 'مغلق' },
    helpKind: {
      ORDER_ITEMS: 'منتج ناقص أو خاطئ',
      PAYMENT_OR_REFUND: 'الدفع أو الاسترداد',
      BUSINESS_STATUS: 'حساب النشاط',
      OTHER: 'أمر آخر',
    },
    eventStatus: { DRAFT: 'مسودة', PUBLISHED: 'منشورة', CANCELLED: 'ملغاة', ENDED: 'انتهت' },
    challengeStatus: { DRAFT: 'مسودة', PUBLISHED: 'جارٍ', PAUSED: 'متوقف مؤقتًا', ENDED: 'انتهى' },
    stampKind: { PURCHASE: 'المشتريات', VISIT: 'الزيارات', EXPERIENCE: 'الأنشطة والتجارب' },
    assurance: {
      MERCHANT_CONFIRMED: 'بتأكيد التاجر (نقدًا أو بجهاز البطاقات)',
      PROVIDER_VERIFIED: 'موثّق من مزوّد الدفع',
      SIMULATED: 'مدفوعات تجريبية (محاكي)',
    },
    branchKind: { PERMANENT: 'متجر دائم', TEMPORARY: 'كشك مؤقت', PICKUP: 'نقطة استلام' },
    branchStatus: { ACTIVE: 'ظاهر للزوار', HIDDEN: 'مخفي', CLOSED: 'مغلق نهائيًا' },
  },
});

export type DomainFamily = keyof typeof domainCopy.en;

/** "SOME_CODE" → "Some code" (fallback for values the copy doesn't know). */
export function humanize(code: string): string {
  const words = code.replace(/[._]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

/** label('category', 'CRAFTS_AND_WEAVING') → "Crafts & weaving". */
export function useDomainLabel(): (family: DomainFamily, value: string | null | undefined) => string {
  const t = useT(domainCopy);
  const { locale } = useLocale();
  return useMemo(
    () => (family: DomainFamily, value: string | null | undefined) => {
      if (!value) return '';
      const key = `${family}.${value}`;
      return lookup(domainCopy[locale], key) !== undefined || lookup(domainCopy.en, key) !== undefined ? t(key as 'category.OTHER') : humanize(value);
    },
    [t, locale],
  );
}
