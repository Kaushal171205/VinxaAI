import type { Metadata } from 'next';
import './globals.css';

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
    <html lang="en">
      <body className="antialiased font-sans">{children}</body>
    </html>
  );
}
