'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Notes, SpeakerId } from '@wrapup/shared';
import { useMeetingStore, useResolvedSegments } from '@/lib/store/useMeetingStore';
import { getPendingStop, subscribeStopStatus } from '@/lib/stream/pendingStop';
import { SharedNotesView } from '@/components/notes/SharedNotesView';
import { PublicSegment, SharedNotesPayload } from '@/components/notes/types';
import {
  RediarizationBanner,
  RediarizationProposalView
} from '@/components/recording/RediarizationBanner';

interface DoneApiResponse extends SharedNotesPayload {
  meeting: SharedNotesPayload['meeting'] & {
    id: string;
    shareToken: string | null;
    shareExpiresAt: string | null;
    allowPublicAsk?: boolean;
  };
}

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

function notesToMarkdown(title: string, notes: Notes): string {
  const lines: string[] = [`# ${notes.title || title}`, '', '## Meeting Summary', notes.summary, ''];
  if ((notes.agenda ?? []).length > 0) {
    lines.push('## Agenda');
    for (const a of notes.agenda ?? []) lines.push(`- ${a}`);
    lines.push('');
  }
  if ((notes.minutesOfMeeting ?? []).length > 0) {
    lines.push('## Minutes of Meeting (MOM)');
    for (const m of notes.minutesOfMeeting ?? []) lines.push(`- ${m}`);
    lines.push('');
  }
  if (notes.decisions.length > 0) {
    lines.push('## Key Decisions & Results');
    for (const d of notes.decisions) lines.push(`- ${d.text}`);
    lines.push('');
  }
  if (notes.actionItems.length > 0) {
    lines.push('## Action Points');
    for (const a of notes.actionItems) {
      const meta = [a.owner || 'Unassigned', a.due ? `Due: ${a.due}` : 'No date stated']
        .filter(Boolean)
        .join(' · ');
      lines.push(`- [ ] ${a.task} (${meta})`);
    }
    lines.push('');
  }
  if (notes.keyPoints.length > 0) {
    lines.push('## Key Points');
    for (const k of notes.keyPoints) lines.push(`- ${k}`);
    lines.push('');
  }
  if (notes.openQuestions.length > 0) {
    lines.push('## Unresolved Issues');
    for (const q of notes.openQuestions) lines.push(`- ${q}`);
    lines.push('');
  }
  return lines.join('\n');
}

export default function MeetingDonePage() {
  const params = useParams<{ id: string }>();
  const meetingId = params.id;
  const store = useMeetingStore();
  const resolvedLines = useResolvedSegments();

  const [payload, setPayload] = useState<DoneApiResponse | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('Extracting decisions & actions…');
  const [generationFailed, setGenerationFailed] = useState<boolean>(false);
  const [retrying, setRetrying] = useState<boolean>(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [shareExpiresAt, setShareExpiresAt] = useState<string | null>(null);
  const [allowPublicAsk, setAllowPublicAsk] = useState<boolean>(false);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rediarizationProposal, setRediarizationProposal] =
    useState<RediarizationProposalView | null>(null);
  const [projectsList, setProjectsList] = useState<Array<{ id: string; name: string }>>([]);

  const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';

  const getAuthHeaders = useCallback((): Record<string, string> => {
    const token = store.ownerToken || getCookieToken();
    return token ? { 'x-owner-token': token } : {};
  }, [store.ownerToken]);

  const fetchDoneData = useCallback(async () => {
    const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/done`, {
      credentials: 'include',
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      if (res.status === 401) {
        setErrorMsg('Owner authentication required to manage this meeting.');
      } else {
        setErrorMsg('Could not load meeting notes.');
      }
      return null;
    }
    const data = (await res.json()) as DoneApiResponse;
    setPayload(data);
    setShareToken(data.meeting.shareToken);
    setShareExpiresAt(data.meeting.shareExpiresAt);
    setAllowPublicAsk(Boolean(data.meeting.allowPublicAsk));
    return data;
  }, [gatewayUrl, meetingId, getAuthHeaders]);

  const fetchRediarization = useCallback(async () => {
    try {
      const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/rediarization`, {
        credentials: 'include',
        headers: getAuthHeaders()
      });
      if (!res.ok) return;
      const data = (await res.json()) as { proposal: RediarizationProposalView | null };
      if (data.proposal) setRediarizationProposal(data.proposal);
    } catch {
      // Optional enhancement; ignore network errors
    }
  }, [gatewayUrl, meetingId, getAuthHeaders]);

  const fetchProjectsList = useCallback(async () => {
    try {
      const res = await fetch(`${gatewayUrl}/projects`, {
        credentials: 'include',
        headers: getAuthHeaders()
      });
      if (!res.ok) return;
      const data = (await res.json()) as { projects?: Array<{ id: string; name: string }> };
      if (Array.isArray(data.projects)) {
        setProjectsList(data.projects.map((p) => ({ id: p.id, name: p.name })));
      }
    } catch {
      // Optional; ignore if offline
    }
  }, [gatewayUrl, getAuthHeaders]);

  const pollUntilNotesReady = useCallback(
    async (isCancelled: () => boolean) => {
      setGenerationFailed(false);
      const data = await fetchDoneData();
      if (!isCancelled() && data?.notes) {
        void fetchRediarization();
        return;
      }
      if (!isCancelled() && data && !data.notes) {
        for (let i = 0; i < 15 && !isCancelled(); i++) {
          await new Promise((r) => setTimeout(r, 700));
          const refreshed = await fetchDoneData();
          if (refreshed?.notes) {
            void fetchRediarization();
            return;
          }
        }
        if (!isCancelled()) {
          setGenerationFailed(true);
        }
      }
    },
    [fetchDoneData, fetchRediarization]
  );

  useEffect(() => {
    const unsub = subscribeStopStatus((msg) => setStatusMessage(msg));
    let cancelled = false;

    async function init() {
      const pending = getPendingStop(meetingId);
      if (pending) {
        const stopResult = await pending;
        if (cancelled) return;
        if (stopResult?.shareToken) setShareToken(stopResult.shareToken);
      }
      await pollUntilNotesReady(() => cancelled);
    }

    void init();
    void fetchProjectsList();
    return () => {
      cancelled = true;
      unsub();
    };
  }, [meetingId, pollUntilNotesReady, fetchProjectsList]);

  const showFeedback = (msg: string) => {
    setCopiedMsg(msg);
    setTimeout(() => setCopiedMsg(null), 2500);
  };

  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const shareUrl = shareToken
    ? appBaseUrl
      ? `${appBaseUrl}/share/${shareToken}`
      : `/share/${shareToken}`
    : null;

  const handleCopyShareLink = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    showFeedback('Share link copied!');
  };

  const handleCopyMarkdown = async () => {
    if (!payload?.notes) return;
    const md = notesToMarkdown(payload.meeting.title, payload.notes);
    await navigator.clipboard.writeText(md);
    showFeedback('Markdown copied!');
  };

  const handleRevoke = async () => {
    const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/share/revoke`, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders()
    });
    if (res.ok) {
      setShareToken(null);
      setShareExpiresAt(null);
      showFeedback('Share link revoked');
    }
  };

  const handleSetExpiry = async (days: number | null) => {
    const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/share/expiry`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ days })
    });
    if (res.ok) {
      const data = (await res.json()) as { shareToken: string; shareExpiresAt: string | null };
      setShareToken(data.shareToken);
      setShareExpiresAt(data.shareExpiresAt);
      showFeedback(days ? `Expires in ${days}d` : 'Expiry set to never');
    }
  };

  const handleTogglePublicAsk = async (nextVal: boolean) => {
    setAllowPublicAsk(nextVal);
    const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/share/public-ask`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ allowPublicAsk: nextVal })
    });
    if (res.ok) {
      showFeedback(nextVal ? 'Viewer Q&A enabled' : 'Viewer Q&A disabled');
    } else {
      setAllowPublicAsk(!nextVal);
    }
  };

  const handleRenameSpeaker = async (speakerId: SpeakerId, name: string) => {
    const res = await fetch(
      `${gatewayUrl}/meetings/${meetingId}/speakers/${encodeURIComponent(speakerId)}/rename`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ name })
      }
    );
    if (res.ok) {
      await fetchDoneData();
      showFeedback('Speaker renamed');
    }
  };

  const handleMergeSpeaker = async (from: SpeakerId, into: SpeakerId) => {
    const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/speakers/merge`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ from, into })
    });
    if (res.ok) {
      await fetchDoneData();
      showFeedback('Speakers merged');
    }
  };

  const handleMoveToProject = async (projectId: string | null) => {
    const res = await fetch(`${gatewayUrl}/projects/move`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ meetingIds: [meetingId], projectId })
    });
    if (res.ok) {
      await fetchDoneData();
      const targetName = projectsList.find((p) => p.id === projectId)?.name;
      showFeedback(projectId ? `Saved to ${targetName || 'project'}` : 'Moved to Unassigned');
    }
  };

  const handleCreateAndAssignProject = async (name: string) => {
    const res = await fetch(`${gatewayUrl}/projects`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ name })
    });
    if (res.ok) {
      const created = (await res.json()) as { id: string; name: string };
      setProjectsList((prev) => [{ id: created.id, name: created.name }, ...prev]);
      await handleMoveToProject(created.id);
    }
  };

  const handleRetryNotes = async () => {
    setRetrying(true);
    setGenerationFailed(false);
    setErrorMsg(null);
    setStatusMessage('Retrying notes generation…');
    try {
      await fetch(`${gatewayUrl}/meetings/${meetingId}/stop`, {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders()
      });
      await pollUntilNotesReady(() => false);
    } finally {
      setRetrying(false);
    }
  };

  const storeSegments: PublicSegment[] = resolvedLines.map((line, idx) => ({
    seq: idx,
    channel: line.channel,
    speakerId: line.canonicalSpeakerId,
    speaker: line.displayName,
    color: line.colorIndex || '#94a3b8',
    startMs: line.startMs,
    endMs: line.endMs ?? null,
    text: line.text
  }));

  const instantSegments: PublicSegment[] =
    payload?.segments && payload.segments.length > 0 ? payload.segments : storeSegments;

  const notesReady = Boolean(payload?.notes);

  const unnamedCount = (payload?.speakers ?? []).filter(
    (s) => !s.aliasOf && s.id !== 'mic:0' && !s.displayName?.trim()
  ).length;

  const rediarizationSlot =
    rediarizationProposal && rediarizationProposal.status === 'ready' ? (
      <RediarizationBanner
        proposal={rediarizationProposal}
        onApply={async () => {
          const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/rediarization/apply`, {
            method: 'POST',
            credentials: 'include',
            headers: getAuthHeaders()
          });
          if (res.ok) {
            setRediarizationProposal((p) => (p ? { ...p, status: 'applied' } : null));
            await fetchDoneData();
            showFeedback('Speaker split updated');
          }
        }}
        onDiscard={async () => {
          await fetch(`${gatewayUrl}/meetings/${meetingId}/rediarization/discard`, {
            method: 'POST',
            credentials: 'include',
            headers: getAuthHeaders()
          });
          setRediarizationProposal((p) => (p ? { ...p, status: 'discarded' } : null));
        }}
      />
    ) : null;

  if (!notesReady) {
    return (
      <div className="min-h-screen bg-stage text-ink">
        <div className="border-b border-line bg-stage">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <Link
              href="/record"
              className="inline-flex items-center gap-1.5 rounded-pill border border-line-soft bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              ← New recording
            </Link>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-pill bg-surface-2 text-accent border border-line-soft">
              Owner
            </span>
          </div>
        </div>

        <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-card border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger flex flex-wrap items-center justify-between gap-3"
            >
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => void handleRetryNotes()}
                disabled={retrying}
                className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-bold"
              >
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          )}

          {generationFailed ? (
            <section
              aria-live="polite"
              className="rounded-card border border-warn/40 bg-warn-bg p-6 space-y-4"
            >
              <div className="space-y-1">
                <h1 className="text-xl font-extrabold text-ink">
                  Notes are taking longer than expected
                </h1>
                <p className="text-sm text-muted">
                  Your transcript is safe below. Retry generating structured notes now.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRetryNotes()}
                disabled={retrying}
                className="rounded-pill bg-accent text-accent-ink px-5 py-2 text-xs font-bold hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {retrying ? 'Generating notes…' : 'Retry notes generation'}
              </button>
            </section>
          ) : (
            <section
              aria-live="polite"
              className="rounded-card border border-line bg-surface p-6 space-y-4"
            >
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className="w-4 h-4 rounded-full border-2 border-accent border-t-transparent animate-spin motion-reduce:animate-none"
                />
                <h1 className="text-base font-bold text-ink">{statusMessage}</h1>
              </div>

              <ol className="space-y-2 text-sm text-muted">
                <li className="flex items-center gap-2 text-ink">
                  <span className="text-success font-mono">✓</span>
                  <span>Saving transcript</span>
                </li>
                <li className="flex items-center gap-2 text-accent font-medium">
                  <span className="font-mono">•</span>
                  <span>Extracting decisions &amp; action items</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="font-mono">○</span>
                  <span>Verifying quotes against transcript</span>
                </li>
              </ol>

              <div className="space-y-2.5 pt-2 animate-pulse motion-reduce:animate-none">
                <div className="h-4 bg-surface-2 rounded w-3/4" />
                <div className="h-4 bg-surface-2 rounded w-full" />
                <div className="h-4 bg-surface-2 rounded w-5/6" />
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-ink">
              Transcript{' '}
              <span className="font-mono text-sm text-muted">
                ({instantSegments.length} lines)
              </span>
            </h2>
            <div className="rounded-card border border-line bg-surface divide-y divide-line/60 overflow-hidden">
              {instantSegments.map((seg) => (
                <div key={seg.seq} className="px-4 py-3 space-y-1">
                  <div className="text-xs font-semibold text-accent">{seg.speaker}</div>
                  <p className="text-sm text-ink leading-relaxed">{seg.text}</p>
                </div>
              ))}
            </div>
          </section>
        </main>
      </div>
    );
  }

  const enrichedData: SharedNotesPayload = {
    ...payload!,
    segments: instantSegments,
    meeting: {
      ...payload!.meeting,
      allowPublicAsk
    }
  };

  return (
    <div className="relative">
      {copiedMsg && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 rounded-pill border border-success/40 bg-surface-2 px-4 py-2 text-xs font-semibold text-success shadow-lg"
        >
          {copiedMsg}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="no-print bg-danger-bg border-b border-danger/30 px-4 py-2 text-center text-xs text-danger"
        >
          {errorMsg}
        </div>
      )}

      {unnamedCount > 0 && (
        <div className="no-print bg-info-bg border-b border-info/30 px-4 py-2 text-center text-xs text-ink">
          {unnamedCount} speaker{unnamedCount > 1 ? 's are' : ' is'} still unnamed. Name them in the{' '}
          <span className="font-semibold text-accent">Speakers</span> card to update all notes and transcript lines.
        </div>
      )}

      <SharedNotesView
        data={enrichedData}
        isOwner={payload?.meeting.role !== 'member'}
        meetingId={meetingId}
        publicToken={shareToken ?? undefined}
        ownerToken={store.ownerToken || getCookieToken()}
        shareUrl={shareUrl}
        shareExpiresAt={shareExpiresAt}
        onCopyLink={() => void handleCopyShareLink()}
        onCopyMarkdown={() => void handleCopyMarkdown()}
        onSetExpiry={handleSetExpiry}
        onRevoke={handleRevoke}
        onTogglePublicAsk={handleTogglePublicAsk}
        onRenameSpeaker={handleRenameSpeaker}
        onMergeSpeaker={handleMergeSpeaker}
        onRetryNotes={handleRetryNotes}
        projects={projectsList}
        onMoveToProject={handleMoveToProject}
        onCreateProject={handleCreateAndAssignProject}
        rediarizationSlot={rediarizationSlot}
      />
    </div>
  );
}
