import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Meeting Notes · WrapUp',
  robots: { index: false, follow: false }
};

export default function DoneLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
