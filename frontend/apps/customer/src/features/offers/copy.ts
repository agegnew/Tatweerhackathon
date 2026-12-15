// Offer wording (store "Offers today", product page, Live Liwa offer rows, event organizer offers), English and Arabic.
import { defineMessages } from '@liwa/i18n';

export const offersCopy = defineMessages({
  en: {
    title: 'Offers today',
    fromShop: 'Offers today from {shop}',
    hint: 'Applied by the shop when you pay, if you qualify.',
    askAtStall: "Ask at the stall for this offer's terms.",
    until: 'Until {date}',
    offerOn: 'Offer on {items}',
    items: { one: '{count} item', other: '{count} items' },
    benefit: {
      percent: '{percent}% off',
      percentOn: '{percent}% off {items}',
      fixed: '{amount} off',
      fixedOn: '{amount} off {items}',
      bogo: 'Buy {buy}, get {free} free',
      bogoOn: 'Buy {buy}, get {free} free: {items}',
      bundle: '{buy} for {amount}',
      bundleOn: '{buy} for {amount}: {items}',
    },
    cond: {
      minSpend: 'When you spend {amount}',
      passport: 'For Liwa passport holders',
      returning: 'For returning visitors',
      follower: 'For people who follow {shop}',
      once: 'Once per visitor',
      notStackable: "Can't be combined with other offers",
    },
  },
  ar: {
    title: 'عروض اليوم',
    fromShop: 'عروض اليوم من {shop}',
    hint: 'يطبّقه المتجر عند الدفع إذا كنت مؤهلًا.',
    askAtStall: 'اسأل في الركن عن شروط هذا العرض.',
    until: 'حتى {date}',
    offerOn: 'عرض على {items}',
    items: { zero: 'لا منتجات', one: 'منتج واحد', two: 'منتجان', few: '{count} منتجات', many: '{count} منتجًا', other: '{count} منتج' },
    benefit: {
      percent: 'خصم {percent}%',
      percentOn: 'خصم {percent}% على {items}',
      fixed: 'خصم {amount}',
      fixedOn: 'خصم {amount} على {items}',
      bogo: 'اشترِ {buy} واحصل على {free} مجانًا',
      bogoOn: 'اشترِ {buy} واحصل على {free} مجانًا: {items}',
      bundle: '{buy} مقابل {amount}',
      bundleOn: '{buy} مقابل {amount}: {items}',
    },
    cond: {
      minSpend: 'عند الشراء بمبلغ {amount}',
      passport: 'لحاملي جواز ليوا',
      returning: 'للزوار العائدين',
      follower: 'لمتابعي {shop}',
      once: 'مرة واحدة لكل زائر',
      notStackable: 'لا يُجمع مع عروض أخرى',
    },
  },
});
