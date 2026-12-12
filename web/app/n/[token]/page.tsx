import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SharedNotesPayload, SharedNotesView } from '@/components/notes/SharedNotesView';

export const dynamic = 'force-dynamic';

function getGatewayBaseUrl(): string {
  return process.env.GATEWAY_INTERNAL_URL || process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
}

async function fetchPublicNotes(token: string): Promise<SharedNotesPayload | null> {
  try {
    const res = await fetch(`${getGatewayBaseUrl()}/public/notes/${encodeURIComponent(token)}`, {
      cache: 'no-store'
    });
    if (!res.ok) return null;
    return (await res.json()) as SharedNotesPayload;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params
}: {
  params: { token: string };
}): Promise<Metadata> {
  const data = await fetchPublicNotes(params.token);
  if (!data) {
    return {
      title: 'Notes Not Found · WrapUp',
      robots: { index: false, follow: false }
    };
  }
  const title = data.notes?.title || data.meeting.title;
  const firstSentence = (data.notes?.summary || 'Shared meeting notes and transcript.')
    .split(/(?<=[.!?])\s+/)[0]
    .slice(0, 160);

  return {
    title: `${title} · WrapUp`,
    description: firstSentence,
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description: firstSentence,
      type: 'article'
    }
  };
}

export default async function SharedNotesPage({ params }: { params: { token: string } }) {
  const data = await fetchPublicNotes(params.token);
  if (!data) {
    notFound();
  }
  return <SharedNotesView data={data} publicToken={params.token} />;
}
