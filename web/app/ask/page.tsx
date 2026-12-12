'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { AskPanel } from '@/components/notes/AskPanel';
import { useMeetingStore } from '@/lib/store/useMeetingStore';

function getCookieToken(): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'wrapup_owner_token' && rest.length > 0) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export default function GlobalAskPage() {
  const router = useRouter();
  const ownerToken = useMeetingStore((s) => s.ownerToken) ?? getCookieToken();

  return (
    <AppShell
      title="Ask Across Meetings"
      subtitle="Cross-meeting AI Q&A with timestamped citations"
      headerActions={
        <Link
          href="/projects"
          className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[36px] inline-flex items-center"
        >
          Browse Projects
        </Link>
      }
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-4">
        <AskPanel
          scope="all"
          ownerToken={ownerToken}
          onSelectCitation={(cit) => {
            router.push(`/meetings/${cit.meetingId}/done#atMs=${cit.atMs}`);
          }}
        />
      </div>
    </AppShell>
  );
}
