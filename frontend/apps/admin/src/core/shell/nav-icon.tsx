import type { ReactNode } from 'react';
import { IconBuilding, IconCalendar, IconChart, IconFlag, IconGift, IconHome, IconMail, IconShield, IconStar, IconTrophy, IconWallet } from '@liwa/ui/icons';
import type { IconName } from '../sections';

export function navIcon(name: IconName, size = 20): ReactNode {
  switch (name) {
    case 'home':
      return <IconHome size={size} />;
    case 'chart':
      return <IconChart size={size} />;
    case 'shield':
      return <IconShield size={size} />;
    case 'building':
      return <IconBuilding size={size} />;
    case 'flag':
      return <IconFlag size={size} />;
    case 'calendar':
      return <IconCalendar size={size} />;
    case 'trophy':
      return <IconTrophy size={size} />;
    case 'gift':
      return <IconGift size={size} />;
    case 'mail':
      return <IconMail size={size} />;
    case 'wallet':
      return <IconWallet size={size} />;
    case 'star':
      return <IconStar size={size} />;
  }
}
