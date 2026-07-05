import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Onslip KDS',
  description: 'Kitchen Display System',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Kiosk: no pinch-zoom.
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
