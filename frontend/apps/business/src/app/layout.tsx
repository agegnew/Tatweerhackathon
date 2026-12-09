import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Liwa Business',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
