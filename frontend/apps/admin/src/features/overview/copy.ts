import { defineMessages } from '@liwa/i18n';

export const overviewCopy = defineMessages({
  en: {
    morning: 'Good morning, {name}',
    afternoon: 'Good afternoon, {name}',
    evening: 'Good evening, {name}',
    hello: 'Hello',
    today: '{region} · {date}',
    attention: 'Needs attention',
    allClear: 'All clear',
    retry: 'Try again',
    unavailable: '—',
    tiles: {
      verify: { one: 'Business waiting for review', other: 'Businesses waiting for review' },
      reports: { one: 'Reported item to check', other: 'Reported items to check' },
      help: { one: 'Help request open', other: 'Help requests open' },
      drafts: { one: 'Event draft not published', other: 'Event drafts not published' },
    },
    oldest: 'oldest {age}',
    noTiles: 'Nothing here needs you right now.',
    open: 'Open',
  },
  ar: {
    morning: 'صباح الخير، {name}',
    afternoon: 'مساء الخير، {name}',
    evening: 'مساء الخير، {name}',
    hello: 'مرحبًا',
    today: '{region} · {date}',
    attention: 'بحاجة إلى متابعة',
    allClear: 'لا شيء معلّق',
    retry: 'حاول مرة أخرى',
    unavailable: '—',
    tiles: {
      verify: { zero: 'لا أنشطة بانتظار المراجعة', one: 'نشاط بانتظار المراجعة', two: 'نشاطان بانتظار المراجعة', few: 'أنشطة بانتظار المراجعة', many: 'نشاطًا بانتظار المراجعة', other: 'نشاط بانتظار المراجعة' },
      reports: { zero: 'لا بلاغات للمراجعة', one: 'بلاغ للمراجعة', two: 'بلاغان للمراجعة', few: 'بلاغات للمراجعة', many: 'بلاغًا للمراجعة', other: 'بلاغ للمراجعة' },
      help: { zero: 'لا طلبات مساعدة مفتوحة', one: 'طلب مساعدة مفتوح', two: 'طلبا مساعدة مفتوحان', few: 'طلبات مساعدة مفتوحة', many: 'طلبًا مفتوحًا', other: 'طلب مساعدة مفتوح' },
      drafts: { zero: 'لا مسودات فعاليات', one: 'مسودة فعالية غير منشورة', two: 'مسودتا فعاليات غير منشورتين', few: 'مسودات فعاليات غير منشورة', many: 'مسودة غير منشورة', other: 'مسودة فعالية غير منشورة' },
    },
    oldest: 'الأقدم {age}',
    noTiles: 'لا شيء يحتاج إلى متابعتك الآن.',
    open: 'فتح',
  },
});
