// One icon per business section (nav, tab bar, More sheet).
import type { ReactElement } from 'react';
import {
  IconBag,
  IconCalendar,
  IconChart,
  IconFlag,
  IconGift,
  IconHome,
  IconMail,
  IconMegaphone,
  IconPin,
  IconQr,
  IconReceipt,
  IconScan,
  IconSettings,
  IconStar,
  IconStore,
  IconTag,
  IconUsers,
  IconWallet,
  type IconProps,
} from '@liwa/ui/icons';
import type { SectionId } from '../permissions';

const ICONS: Record<SectionId, (p: IconProps) => ReactElement> = {
  home: IconHome,
  sell: IconBag,
  orders: IconReceipt,
  counter: IconScan,
  catalog: IconTag,
  seasons: IconCalendar,
  stickers: IconQr,
  profile: IconStore,
  branches: IconPin,
  settings: IconSettings,
  offers: IconGift,
  posts: IconMegaphone,
  newsletter: IconMail,
  campaigns: IconFlag,
  reviews: IconStar,
  settlements: IconWallet,
  analytics: IconChart,
  team: IconUsers,
};

export function SectionIcon({ id, size = 22 }: { id: SectionId; size?: number }) {
  const Icon = ICONS[id];
  return <Icon size={size} aria-hidden="true" />;
}
