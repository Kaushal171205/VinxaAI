import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Link unavailable · WrapUp',
  robots: { index: false, follow: false }
};

export default function PublicNotesNotFound() {
  return (
    <main className="min-h-screen bg-stage text-ink flex items-center justify-center px-4">
      <div className="max-w-md w-full rounded-card border border-line bg-surface p-6 text-center space-y-4">
        <h1 className="text-xl font-extrabold text-ink">This link is no longer available.</h1>
        <p className="text-sm text-muted">
          The meeting owner may have revoked this share link or it has expired.
        </p>
        <Link
          href="/"
          className="inline-flex items-center justify-center rounded-pill bg-accent text-accent-ink px-4 py-2 text-xs font-bold hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Go to WrapUp
        </Link>
      </div>
    </main>
  );
}
