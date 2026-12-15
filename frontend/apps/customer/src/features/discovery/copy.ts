// Visitor-facing strings of discovery (Explore additions, the Live Liwa / Return to Liwa tiles) and of the small pieces
// the storefront, Live Liwa and events screens share: open state, temporary-stall dates, back pill, error note.
// "Liwa" is "ليوا". Arabic needs a fluent review before the finals, like every other dictionary.
import { defineMessages } from '@liwa/i18n';

export const discoveryCopy = defineMessages({
  en: {
    open: {
      until: 'Open until {time}',
      now: 'Open now',
      closed: 'Closed now',
      opensToday: 'Closed now · Opens at {time}',
      opensTomorrow: 'Closed now · Opens tomorrow at {time}',
    },
    stall: {
      hereUntil: 'Here until {date}',
    },
    offerToday: 'Offer today',
    rating: { one: 'Rated {avg} out of 5 from {count} review', other: 'Rated {avg} out of 5 from {count} reviews' },
    tiles: {
      label: 'News and events in Liwa',
      liveTitle: 'Live Liwa',
      liveLine: '{shop}: {title}',
      liveEmpty: 'Nothing live right now',
      liveGeneric: "See what's new",
      eventsTitle: 'Return to Liwa',
      eventsLine: '{date} · {title}',
      eventsEmpty: 'No events announced yet',
      eventsGeneric: 'See upcoming events',
    },
    segments: {
      label: 'Live Liwa',
      posts: 'Posts',
      events: 'Events',
    },
    back: {
      explore: 'Explore',
    },
    aLiwaBusiness: 'A Liwa family business',
    tryAgain: 'Try again',
  },
  ar: {
    open: {
      until: 'مفتوح حتى {time}',
      now: 'مفتوح الآن',
      closed: 'مغلق الآن',
      opensToday: 'مغلق الآن · يفتح الساعة {time}',
      opensTomorrow: 'مغلق الآن · يفتح غدًا الساعة {time}',
    },
    stall: {
      hereUntil: 'هنا حتى {date}',
    },
    offerToday: 'عرض اليوم',
    rating: {
      one: 'التقييم {avg} من 5 من مراجعة واحدة',
      two: 'التقييم {avg} من 5 من مراجعتين',
      few: 'التقييم {avg} من 5 من {count} مراجعات',
      many: 'التقييم {avg} من 5 من {count} مراجعة',
      other: 'التقييم {avg} من 5 من {count} مراجعة',
    },
    tiles: {
      label: 'أخبار وفعاليات ليوا',
      liveTitle: 'ليوا الآن',
      liveLine: '{shop}: {title}',
      liveEmpty: 'لا جديد الآن',
      liveGeneric: 'شاهد الجديد',
      eventsTitle: 'العودة إلى ليوا',
      eventsLine: '{date} · {title}',
      eventsEmpty: 'لم يُعلن عن فعاليات بعد',
      eventsGeneric: 'شاهد الفعاليات القادمة',
    },
    segments: {
      label: 'ليوا الآن',
      posts: 'المنشورات',
      events: 'الفعاليات',
    },
    back: {
      explore: 'استكشف',
    },
    aLiwaBusiness: 'نشاط عائلي من ليوا',
    tryAgain: 'حاول مرة أخرى',
  },
});
