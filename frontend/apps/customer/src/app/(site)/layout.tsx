import { SiteShell } from '@/core/ui/site-shell';

export default function SiteLayout({ children }: LayoutProps<'/'>) {
  return <SiteShell>{children}</SiteShell>;
}
