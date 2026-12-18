// The demo region's branch names, addresses and product variant labels are free text the merchants typed in English.
// For Arabic readers the known ones are shown in Arabic; anything else (a merchant's own text) is shown as typed.
import type { Locale } from '@liwa/i18n';

const AR: Record<string, string> = {
  'Falcon tent': 'خيمة الصقور',
  'Festival stall': 'كشك المهرجان',
  'Camel yard': 'حظيرة الإبل',
  'Gahwa corner': 'ركن القهوة',
  'Karak stand': 'كشك الكرك',
  'Pottery studio': 'ورشة الفخار',
  'Moreeb base': 'قاعدة تل مرعب',
  'Star camp': 'مخيم النجوم',
  'Weaving tent': 'خيمة النسيج',
  'Kitchen stall': 'كشك المطبخ',
  'Liwa Date Festival, Mezaira': 'مهرجان ليوا للرطب، مزيرعة',
  'Liwa Oasis edge, Mezaira': 'طرف واحة ليوا، مزيرعة',
  'Liwa Market, Mezaira': 'سوق ليوا، مزيرعة',
  'Liwa Date Festival, main gate': 'مهرجان ليوا للرطب، البوابة الرئيسية',
  'Heritage village, Hamim': 'القرية التراثية، حميم',
  'Moreeb Dune road, Liwa': 'طريق تل مرعب، ليوا',
  'Near Moreeb Dune, Liwa': 'قرب تل مرعب، ليوا',
  'Liwa Date Festival food court': 'ساحة المطاعم، مهرجان ليوا للرطب',
  'Dates pack': 'عبوة تمر',
  'Honey jar': 'مرطبان عسل',
  'Coffee pack': 'عبوة قهوة',
  'Woven coaster': 'قاعدة منسوجة',
  'Handmade soap': 'صابون يدوي',
  'Palm bookmark': 'فاصل كتاب من السعف',
  'Date syrup': 'دبس التمر',
  'Roasted coffee': 'قهوة محمّصة',
  'Spice pouch': 'كيس بهارات',
  'Heritage print': 'لوحة تراثية',
  'Small woven pouch': 'حقيبة منسوجة صغيرة',
  'Mini pottery': 'فخار صغير',
  'Collect your order at the merchant pickup point.': 'استلم طلبك من نقطة الاستلام لدى التاجر.',
};

/** A branch name, public address, variant label or pickup note in the reader's language when it is a known demo text. */
export function demoText(text: string | null | undefined, locale: Locale): string {
  if (!text) return '';
  return (locale === 'ar' && AR[text.trim()]) || text;
}
