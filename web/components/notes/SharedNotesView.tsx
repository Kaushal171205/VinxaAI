'use client';

import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { SpeakerId } from '@wrapup/shared';
import {
  ActionPushStatus,
  EvidenceItem,
  SharedNotesPayload,
  computeDurationMinutes,
  computeTalkTimeBySpeaker,
  findSpeakerAtTimestamp,
  verifyItemAgainstSegments
} from './types';
import { NotesAppBar, NotesHeader, SectionNav } from './NotesHeaderAndNav';
import {
  ActionItemRow,
  DecisionCard,
  EmptyState,
  MomentsStrip,
  SummaryCard
} from './NotesSections';
import { TranscriptReadOnly } from './TranscriptReadOnly';
import { EvidenceDrawer } from './EvidenceDrawer';
import { AskCard, ProjectAssignCard, ShareCard, SpeakersCard } from './RightRailCards';

export type { SharedNotesPayload, PublicMeetingMeta, PublicSpeaker, PublicSegment, PublicMoment } from './types';

export interface SharedNotesViewProps {
  data: SharedNotesPayload;
  isOwner?: boolean;
  meetingId?: string;
  publicToken?: string;
  ownerToken?: string | null;
  shareUrl?: string | null;
  shareExpiresAt?: string | null;
  onCopyLink?: () => void;
  onCopyMarkdown?: () => void;
  onSetExpiry?: (days: number | null) => Promise<void>;
  onRevoke?: () => Promise<void>;
  onTogglePublicAsk?: (next: boolean) => Promise<void>;
  onRenameSpeaker?: (speakerId: SpeakerId, name: string) => Promise<void>;
  onMergeSpeaker?: (from: SpeakerId, into: SpeakerId) => Promise<void>;
  onRetryNotes?: () => Promise<void>;
  projects?: Array<{ id: string; name: string }>;
  onMoveToProject?: (projectId: string | null) => Promise<void>;
  onCreateProject?: (name: string) => Promise<void>;
  rediarizationSlot?: React.ReactNode;
}

export function SharedNotesView({
  data,
  isOwner = false,
  meetingId,
  publicToken,
  ownerToken,
  shareUrl = null,
  shareExpiresAt = null,
  onCopyLink,
  onCopyMarkdown,
  onSetExpiry,
  onRevoke,
  onTogglePublicAsk,
  onRenameSpeaker,
  onMergeSpeaker,
  onRetryNotes,
  projects = [],
  onMoveToProject,
  onCreateProject,
  rediarizationSlot
}: SharedNotesViewProps) {
  const { meeting, speakers, notes, segments, moments } = data;
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const [activeSection, setActiveSection] = useState<string>('summary');
  const [drawerIdx, setDrawerIdx] = useState<number | null>(null);
  const [checkedActions, setCheckedActions] = useState<Record<number, boolean>>({});
  const [pushStatuses, setPushStatuses] = useState<Record<number, { status: ActionPushStatus; key?: string }>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const durationMinutes = useMemo(
    () => computeDurationMinutes(meeting.startedAt, meeting.endedAt, segments),
    [meeting.startedAt, meeting.endedAt, segments]
  );
  const talkStats = useMemo(() => computeTalkTimeBySpeaker(segments), [segments]);
  const speakerColorMap = useMemo(() => new Map(speakers.map((s) => [s.id, s.color])), [speakers]);

  // Compute per-item verification & build unified EvidenceDrawer items list
  const { decisionItems, actionItems, allEvidence, verifiedCount, totalCount } = useMemo(() => {
    const decs = notes?.decisions ?? [];
    const acts = notes?.actionItems ?? [];
    const decVerified: Array<{ verified: boolean; reason?: string; spk: ReturnType<typeof findSpeakerAtTimestamp> }> = [];
    const actVerified: Array<{ verified: boolean; reason?: string }> = [];
    const evidence: EvidenceItem[] = [];

    decs.forEach((d, idx) => {
      const spk = findSpeakerAtTimestamp(d.atMs, segments);
      const check = verifyItemAgainstSegments(d.quote, d.atMs, segments, notes?.degraded);
      decVerified.push({ ...check, spk });
      evidence.push({
        kind: 'decision',
        index: idx,
        title: d.text,
        atMs: d.atMs,
        quote: d.quote,
        speakerName: spk.name,
        speakerId: spk.id,
        speakerColor: spk.color,
        verified: check.verified,
        unverifiedReason: check.reason
      });
    });

    acts.forEach((a, idx) => {
      const check = verifyItemAgainstSegments(a.quote, a.atMs, segments, notes?.degraded);
      actVerified.push(check);
      evidence.push({
        kind: 'action',
        index: idx,
        title: a.task,
        atMs: a.atMs,
        quote: a.quote,
        speakerName: a.owner?.trim() || 'Unassigned',
        speakerId: a.ownerSpeakerId ?? undefined,
        speakerColor: a.ownerSpeakerId ? speakerColorMap.get(a.ownerSpeakerId) : undefined,
        verified: check.verified,
        unverifiedReason: check.reason
      });
    });

    const total = notes?.totalCount ?? evidence.length;
    const verified = notes?.verifiedCount ?? evidence.filter((e) => e.verified).length;
    return { decisionItems: decVerified, actionItems: actVerified, allEvidence: evidence, verifiedCount: verified, totalCount: total };
  }, [notes, segments, speakerColorMap]);

  const jumpToTimestamp = useCallback(
    (atMs: number) => {
      if (segments.length === 0) return;
      let bestSeg = segments[0];
      let bestDiff = Math.abs(bestSeg.startMs - atMs);
      for (const seg of segments) {
        const diff = Math.abs(seg.startMs - atMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSeg = seg;
        }
      }
      setHighlightedSeq(bestSeg.seq);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightedSeq(null), 2000);

      requestAnimationFrame(() => {
        const el = document.getElementById(`seg-${bestSeg.seq}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    },
    [segments]
  );

  // Scroll-spy for sticky section nav
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const ids = ['summary', 'decisions', 'action-items', 'key-points', 'open-questions', 'moments', 'transcript'];
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: '-120px 0px -60% 0px', threshold: 0.05 }
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) obs.observe(el);
    }
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const onJump = (ev: Event) => {
      const detail = (ev as CustomEvent<{ atMs?: number }>).detail;
      if (typeof detail?.atMs === 'number') jumpToTimestamp(detail.atMs);
    };
    window.addEventListener('wrapup:jump-to-ms', onJump);
    const hashMatch = window.location.hash.match(/atMs=(\d+)/);
    if (hashMatch) jumpToTimestamp(Number.parseInt(hashMatch[1], 10));
    return () => window.removeEventListener('wrapup:jump-to-ms', onJump);
  }, [jumpToTimestamp]);

  const selectedIndices = Object.entries(checkedActions)
    .filter(([, v]) => v)
    .map(([k]) => Number.parseInt(k, 10));

  const handleSendSelectedToJira = () => {
    const next: Record<number, { status: ActionPushStatus; key?: string }> = { ...pushStatuses };
    selectedIndices.forEach((idx, i) => {
      next[idx] = { status: 'sent', key: `JIRA-${123 + i}` };
    });
    setPushStatuses(next);
    setCheckedActions({});
  };

  const isShortMeeting =
    durationMinutes < 3 ||
    ((notes?.decisions.length ?? 0) === 0 && (notes?.actionItems.length ?? 0) === 0);

  const navItems = [
    { id: 'summary', label: 'Summary' },
    { id: 'agenda', label: 'Agenda', count: notes?.agenda?.length ?? 0 },
    { id: 'mom', label: 'MOM', count: notes?.minutesOfMeeting?.length ?? 0 },
    { id: 'decisions', label: 'Decisions', count: notes?.decisions.length ?? 0 },
    { id: 'action-items', label: 'Action Points', count: notes?.actionItems.length ?? 0 },
    { id: 'open-questions', label: 'Unresolved', count: notes?.openQuestions.length ?? 0 },
    { id: 'moments', label: 'Moments', count: moments.length },
    { id: 'transcript', label: 'Transcript', count: segments.length }
  ];

  const showPublicAsk = !isOwner && Boolean(publicToken && meeting.allowPublicAsk);

  return (
    <div className="min-h-screen bg-stage text-ink">
      <NotesAppBar
        title={notes?.title || meeting.title}
        isOwner={isOwner}
        hasShareLink={Boolean(shareUrl)}
        project={isOwner ? meeting.project ?? null : null}
        onShareClick={() => {
          document.getElementById('share-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
        onCopyLink={onCopyLink}
        onCopyMarkdown={onCopyMarkdown}
        onOpenPublicPage={
          shareUrl ? () => window.open(shareUrl, '_blank', 'noopener,noreferrer') : undefined
        }
        onPrint={() => window.print()}
      />

      <NotesHeader
        isOwner={isOwner}
        title={notes?.title || meeting.title}
        startedAt={meeting.startedAt}
        durationMinutes={durationMinutes}
        speakers={speakers}
        verifiedCount={verifiedCount}
        totalCount={totalCount}
        isShortMeeting={isShortMeeting}
        onJumpToFirstUnverified={() => {
          const el = document.querySelector('[data-unverified="true"]');
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
        onViewTranscript={() => {
          document.getElementById('transcript')?.scrollIntoView({ behavior: 'smooth' });
        }}
      />

      <SectionNav items={navItems} activeId={activeSection} />

      <main
        className={`mx-auto px-4 sm:px-6 py-8 sm:py-10 ${
          isOwner
            ? 'max-w-7xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-start'
            : 'max-w-[780px] space-y-9'
        }`}
      >
        {/* Main Notes Column */}
        <div className="space-y-9 min-w-0">
          {notes?.degraded && (
            <div className="rounded-2xl border border-warn/40 bg-warn-bg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-ink">
              <span>Short notes only (AI final pass degraded). Full transcript is preserved below.</span>
              {isOwner && onRetryNotes && (
                <button
                  type="button"
                  onClick={() => void onRetryNotes()}
                  className="rounded-pill bg-warn text-accent-ink px-3.5 py-1 text-xs font-bold"
                >
                  Retry notes
                </button>
              )}
            </div>
          )}

          <SummaryCard
            summary={notes?.summary || 'No summary generated yet.'}
            durationMinutes={durationMinutes}
            speakerCount={speakers.filter((s) => !s.aliasOf).length || 1}
            itemCount={totalCount}
            talkStats={talkStats}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section id="agenda" className="scroll-mt-32 space-y-3">
              <h2 className="text-lg font-bold text-ink">Agenda</h2>
              {notes?.agenda && notes.agenda.length > 0 ? (
                <ul className="rounded-card border border-line bg-surface p-5 list-disc list-inside space-y-2 text-sm text-ink">
                  {notes.agenda.map((topic, i) => (
                    <li key={i}>{topic}</li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="≡" message="No explicit agenda was stated." />
              )}
            </section>

            <section id="mom" className="scroll-mt-32 space-y-3">
              <h2 className="text-lg font-bold text-ink">Minutes of Meeting (MOM)</h2>
              {notes?.minutesOfMeeting && notes.minutesOfMeeting.length > 0 ? (
                <ul className="rounded-card border border-line bg-surface p-5 list-disc list-inside space-y-2 text-sm text-ink">
                  {notes.minutesOfMeeting.map((point, i) => (
                    <li key={i}>{point}</li>
                  ))}
                </ul>
              ) : notes && notes.keyPoints.length > 0 ? (
                <ul className="rounded-card border border-line bg-surface p-5 list-disc list-inside space-y-2 text-sm text-ink">
                  {notes.keyPoints.map((kp, i) => (
                    <li key={i}>{kp}</li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="•" message="No detailed discussion points recorded." />
              )}
            </section>
          </div>

          <section id="decisions" className="scroll-mt-32 space-y-3">
            <h2 className="text-lg font-bold text-ink">
              Key Decisions &amp; Results <span className="font-mono text-sm text-muted">({notes?.decisions.length ?? 0})</span>
            </h2>
            {notes && notes.decisions.length > 0 ? (
              <div className="space-y-3">
                {notes.decisions.map((d, idx) => (
                  <DecisionCard
                    key={idx}
                    index={idx}
                    decision={d}
                    speakerName={decisionItems[idx].spk.name}
                    speakerId={decisionItems[idx].spk.id}
                    speakerColor={decisionItems[idx].spk.color}
                    verified={decisionItems[idx].verified}
                    unverifiedReason={decisionItems[idx].reason}
                    onOpenEvidence={() => setDrawerIdx(idx)}
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon="✓" message="No decisions were detected in this meeting." />
            )}
          </section>

          <section id="action-items" className="scroll-mt-32 space-y-3">
            <h2 className="text-lg font-bold text-ink">
              Action Points <span className="font-mono text-sm text-muted">({notes?.actionItems.length ?? 0})</span>
            </h2>
            {notes && notes.actionItems.length > 0 ? (
              <div className="space-y-3">
                {notes.actionItems.map((item, idx) => (
                  <ActionItemRow
                    key={idx}
                    index={idx}
                    item={item}
                    isOwner={isOwner}
                    checked={Boolean(checkedActions[idx])}
                    onToggleCheck={(i) => setCheckedActions((prev) => ({ ...prev, [i]: !prev[i] }))}
                    speakerColor={item.ownerSpeakerId ? speakerColorMap.get(item.ownerSpeakerId) : undefined}
                    verified={actionItems[idx].verified}
                    unverifiedReason={actionItems[idx].reason}
                    pushStatus={pushStatuses[idx]?.status}
                    pushedKey={pushStatuses[idx]?.key}
                    onOpenEvidence={() => setDrawerIdx((notes.decisions.length ?? 0) + idx)}
                    onRetryPush={(i) => setPushStatuses((prev) => ({ ...prev, [i]: { status: 'sent', key: `JIRA-${123 + i}` } }))}
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon="☐" message="No action items were detected." />
            )}
          </section>

          {isOwner && selectedIndices.length > 0 && (
            <div className="no-print sticky bottom-4 z-30 rounded-pill border border-accent/50 bg-surface-2 px-4 py-2.5 shadow-2xl flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-ink">
                {selectedIndices.length} selected
              </span>
              <button
                type="button"
                onClick={handleSendSelectedToJira}
                className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-bold"
              >
                Review and send to Jira
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section id="key-points" className="scroll-mt-32 space-y-3">
              <h2 className="text-lg font-bold text-ink">Key Points</h2>
              {notes && notes.keyPoints.length > 0 ? (
                <ul className="rounded-card border border-line bg-surface p-5 list-disc list-inside space-y-2 text-sm text-ink">
                  {notes.keyPoints.map((kp, i) => (
                    <li key={i}>{kp}</li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="•" message="No key points recorded." />
              )}
            </section>

            <section id="open-questions" className="scroll-mt-32 space-y-3">
              <h2 className="text-lg font-bold text-ink">Unresolved Issues</h2>
              {notes && notes.openQuestions.length > 0 ? (
                <ul className="rounded-card border border-line bg-surface p-5 list-disc list-inside space-y-2 text-sm text-ink">
                  {notes.openQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="?" message="No unresolved issues." />
              )}
            </section>
          </div>

          <section id="moments" className="scroll-mt-32 space-y-3">
            <h2 className="text-lg font-bold text-ink">Moments</h2>
            <MomentsStrip moments={moments} onJumpToMs={jumpToTimestamp} />
          </section>

          {showPublicAsk && (
            <div className="no-print">
              <AskCard
                isOwner={false}
                publicToken={publicToken}
                onSelectCitation={(cit) => jumpToTimestamp(cit.atMs)}
              />
            </div>
          )}

          <TranscriptReadOnly segments={segments} highlightedSeq={highlightedSeq} />
        </div>

        {/* Right Rail (Owner View) */}
        {isOwner && (
          <aside className="no-print space-y-5 lg:sticky lg:top-28">
            {onMoveToProject && (
              <ProjectAssignCard
                projects={projects}
                currentProjectId={meeting.project?.id ?? null}
                onMoveToProject={onMoveToProject}
                onCreateProject={onCreateProject}
              />
            )}

            <ShareCard
              shareUrl={shareUrl}
              shareExpiresAt={shareExpiresAt}
              allowPublicAsk={Boolean(meeting.allowPublicAsk)}
              onCopyLink={onCopyLink ?? (() => {})}
              onSetExpiry={onSetExpiry ?? (async () => {})}
              onRevoke={onRevoke ?? (async () => {})}
              onTogglePublicAsk={onTogglePublicAsk ?? (async () => {})}
            />

            <AskCard
              isOwner={true}
              meetingId={meetingId}
              ownerToken={ownerToken}
              onSelectCitation={(cit) => jumpToTimestamp(cit.atMs)}
            />

            <SpeakersCard
              speakers={speakers}
              talkStats={talkStats}
              onRenameSpeaker={onRenameSpeaker}
              onMergeSpeaker={onMergeSpeaker}
            />

            {rediarizationSlot}
          </aside>
        )}
      </main>

      <footer className="hidden print:block border-t border-paper-line pt-3 mt-6 text-xs text-paper-muted">
        {notes?.title || meeting.title} · Generated by WrapUp
      </footer>

      <EvidenceDrawer
        items={allEvidence}
        activeIndex={drawerIdx}
        segments={segments}
        onClose={() => setDrawerIdx(null)}
        onChangeIndex={setDrawerIdx}
        onOpenInTranscript={jumpToTimestamp}
      />
    </div>
  );
}
