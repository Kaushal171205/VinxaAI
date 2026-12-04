import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap'
});

export const metadata: Metadata = {
  title: 'WrapUp - Zero-Install Meeting Intelligence',
  description: 'Live transcription and meeting intelligence directly in your browser'
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={plusJakarta.variable}>
      <body className="antialiased font-sans bg-stage text-ink min-h-screen">{children}</body>
    </html>
  );
}
