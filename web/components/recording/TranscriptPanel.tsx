'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { GapSegment, Moment, SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import {
  PendingNamePrompt,
  ResolvedTranscriptLine,
  SpeakerSuggestion
} from '@/lib/store/useMeetingStore';
import { Button, Paper, SpeakerPill, Tabs } from '@/src/ui';
import { TranscriptLine } from './TranscriptLine';
import { NamePromptCard } from './NamePromptCard';
import { MomentsTimeline } from './MomentsTimeline';

export interface TranscriptPanelProps {
  variant?: 'full' | 'compact';
  lines: ResolvedTranscriptLine[];
  gaps?: GapSegment[];
  moments?: Moment[];
  speakers: Record<string, SpeakerRecord>;
  roster?: string[];
  pendingPrompts?: PendingNamePrompt[];
  suggestions?: SpeakerSuggestion[];
  canUndo?: boolean;
  onRenameSpeaker: (speakerId: SpeakerId, newName: string) => void;
  onMergeSpeaker: (from: SpeakerId, into: SpeakerId) => void;
  onReassignLine: (segmentId: string, toSpeakerId: SpeakerId) => void;
  onUndo?: () => void;
  onSkipPrompt?: (speakerId: SpeakerId) => void;
  onDismissSuggestion?: (key: string) => void;
  onSelectMoment?: (atMs: number) => void;
  highlightedTimeMs?: number | null;
  onLineRender?: (segmentId: string) => void;
}

type PanelTab = 'live' | 'highlights' | 'moments';
type PopoverMode = 'menu' | 'rename' | 'merge' | 'reassign';

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TranscriptPanel({
  variant = 'full',
  lines,
  gaps = [],
  moments = [],
  speakers,
  roster = [],
  pendingPrompts = [],
  suggestions = [],
  canUndo = false,
  onRenameSpeaker,
  onMergeSpeaker,
  onReassignLine,
  onUndo,
  onSkipPrompt,
  onDismissSuggestion,
  onSelectMoment,
  highlightedTimeMs,
  onLineRender
}: TranscriptPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<PanelTab>('live');
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [popover, setPopover] = useState<{
    segmentId: string;
    speakerId: SpeakerId;
    displayName: string;
    mode: PopoverMode;
  } | null>(null);
  const [renameInput, setRenameInput] = useState('');

  const latestFinalText = useMemo(() => {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].isFinal) return lines[i].text;
    }
    return '';
  }, [lines]);

  const canonicalSpeakers = useMemo(() => {
    return Object.values(speakers)
      .filter((s) => s.aliasOf === null)
      .sort((a, b) => a.firstSeenMs - b.firstSeenMs)
      .map((s) => ({
        ...s,
        resolvedName: resolveSpeaker({ speakerId: s.id }, speakers).displayName
      }));
  }, [speakers]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    setIsAtBottom(scrollHeight - scrollTop - clientHeight < 70);
  };

  useEffect(() => {
    if (isAtBottom && containerRef.current && activeTab === 'live') {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [lines, isAtBottom, activeTab]);

  useEffect(() => {
    if (highlightedTimeMs !== null && highlightedTimeMs !== undefined && containerRef.current) {
      const target = containerRef.current.querySelector(`[data-tms="${highlightedTimeMs}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [highlightedTimeMs]);

  const scrollToBottom = () => {
    if (containerRef.current) {
      containerRef.current.scrollTo({
        top: containerRef.current.scrollHeight,
        behavior: 'smooth'
      });
      setIsAtBottom(true);
    }
  };

  const handleOpenPopover = useCallback(
    (segmentId: string, speakerId: SpeakerId, displayName: string) => {
      setPopover({ segmentId, speakerId, displayName, mode: 'menu' });
      setRenameInput(displayName);
    },
    []
  );

  const items = useMemo(() => {
    type TimelineItem =
      | { kind: 'line'; sortMs: number; line: ResolvedTranscriptLine }
      | { kind: 'gap'; sortMs: number; gap: GapSegment };

    const merged: TimelineItem[] = lines.map((line) => ({
      kind: 'line',
      sortMs: line.startMs,
      line
    }));
    for (const gap of gaps) {
      merged.push({ kind: 'gap', sortMs: gap.startMs, gap });
    }
    merged.sort((a, b) => a.sortMs - b.sortMs);
    return merged;
  }, [lines, gaps]);

  // Compact variant for PiP / MiniWindow (last 3 lines, 15px, SpeakerPill + text only)
  if (variant === 'compact') {
    const compactLines = lines.slice(-3);
    return (
      <div className="space-y-1.5 text-[15px] leading-snug">
        {compactLines.length === 0 ? (
          <p className="text-muted text-xs italic">Waiting for speech...</p>
        ) : (
          compactLines.map((line) => {
            const spk = speakers[line.canonicalSpeakerId];
            return (
              <div
                key={line.id}
                data-segment-id={line.id}
                className="flex items-start gap-2 rounded-lg px-2 py-1 bg-surface/80"
              >
                <SpeakerPill
                  name={line.displayName}
                  speakerId={line.canonicalSpeakerId}
                  colorIndex={line.colorIndex}
                  tentative={spk?.tentative}
                  className="shrink-0"
                />
                <span className={line.isFinal ? 'text-ink' : 'text-muted italic'}>
                  {line.text}
                </span>
              </div>
            );
          })
        )}
      </div>
    );
  }

  const jumpToLineAt = (atMs: number) => {
    setActiveTab('live');
    onSelectMoment?.(atMs);
  };

  return (
    <Paper className="flex-1 flex flex-col overflow-hidden relative min-h-[420px]">
      {/* Accessible screen-reader announcement for finalized lines */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestFinalText}
      </div>

      <Tabs
        items={[
          { id: 'live', label: 'Live Transcript' },
          { id: 'highlights', label: `Highlights (${moments.length})` },
          { id: 'moments', label: 'Moments' }
        ]}
        activeId={activeTab}
        onChange={setActiveTab}
        rightSlot={
          !isAtBottom && activeTab === 'live' ? (
            <Button variant="outline" size="sm" onClick={scrollToBottom}>
              Jump to latest ↓
            </Button>
          ) : undefined
        }
      />

      {activeTab === 'live' && (
        <>
          <div
            ref={containerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto divide-y divide-paper-line/50"
          >
            {items.length === 0 ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-8 text-paper-muted">
                <p className="text-base font-semibold text-paper-ink">Listening for speech...</p>
                <p className="text-sm mt-1">
                  Speak into your mic or play meeting audio in the shared tab.
                </p>
              </div>
            ) : (
              items.map((item) => {
                if (item.kind === 'gap') {
                  return (
                    <div
                      key={`gap-${item.gap.startMs}-${item.gap.endMs}`}
                      className="grid grid-cols-[64px_160px_1fr] items-center gap-3 px-5 py-2.5 text-sm italic text-paper-muted"
                    >
                      <span className="font-mono text-[15px] tabular-nums">
                        {formatClock(item.gap.startMs)}
                      </span>
                      <span />
                      <span>
                        [audio interrupted {formatClock(item.gap.startMs)} – {formatClock(item.gap.endMs)}]
                      </span>
                    </div>
                  );
                }

                const line = item.line;
                const spk = speakers[line.canonicalSpeakerId];
                const isMoment = moments.some((m) => Math.abs(m.atMs - line.startMs) < 3000);
                const isTargetHighlight =
                  highlightedTimeMs !== null &&
                  highlightedTimeMs !== undefined &&
                  Math.abs(line.startMs - highlightedTimeMs) < 3000;

                return (
                  <TranscriptLine
                    key={line.id}
                    id={line.id}
                    startMs={line.startMs}
                    text={line.text}
                    isFinal={line.isFinal}
                    canonicalSpeakerId={line.canonicalSpeakerId}
                    displayName={line.displayName}
                    colorIndex={line.colorIndex}
                    tentative={Boolean(spk?.tentative)}
                    isMoment={isMoment}
                    isTargetHighlight={isTargetHighlight}
                    onOpenPopover={handleOpenPopover}
                    onRender={onLineRender}
                  />
                );
              })
            )}
          </div>

          {onSkipPrompt && (
            <NamePromptCard
              pendingPrompts={pendingPrompts}
              speakers={speakers}
              roster={roster}
              suggestions={suggestions}
              onRename={onRenameSpeaker}
              onMerge={onMergeSpeaker}
              onSkip={onSkipPrompt}
              onDismissSuggestion={onDismissSuggestion}
            />
          )}

          <MomentsTimeline
            moments={moments}
            lines={lines}
            gaps={gaps}
            speakers={speakers}
            onSelectMoment={jumpToLineAt}
            onViewAllHighlights={() => setActiveTab('highlights')}
          />
        </>
      )}

      {activeTab !== 'live' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {moments.length === 0 ? (
            <p className="text-sm text-paper-muted py-8 text-center">
              No highlights yet. Press <kbd className="px-1.5 py-0.5 rounded bg-mint text-accent-deep font-mono text-xs">Alt+H</kbd> during the call to mark a moment.
            </p>
          ) : (
            moments.map((m) => {
              const nearest = lines.find((l) => Math.abs(l.startMs - m.atMs) < 4000);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-input border border-paper-line p-3.5 hover:bg-mint/20"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs text-paper-muted">
                      <span className="font-mono font-semibold text-accent-deep">{formatClock(m.atMs)}</span>
                      {nearest && <span className="font-semibold text-paper-ink">{nearest.displayName}</span>}
                      <span>· {m.label}</span>
                    </div>
                    {nearest && <p className="text-sm text-paper-ink truncate">{nearest.text}</p>}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => jumpToLineAt(m.atMs)}>
                    Jump
                  </Button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Speaker Action Popover (Rename, Merge, Reassign, Undo) */}
      {popover && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-card bg-paper text-paper-ink border border-paper-line shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-paper-line pb-2.5">
              <span className="text-sm font-bold">
                {popover.mode === 'menu' && `Speaker: ${popover.displayName}`}
                {popover.mode === 'rename' && `Rename ${popover.displayName}`}
                {popover.mode === 'merge' && `Merge ${popover.displayName} into...`}
                {popover.mode === 'reassign' && 'Reassign this line to...'}
              </span>
              <button
                type="button"
                aria-label="Close speaker menu"
                onClick={() => setPopover(null)}
                className="text-paper-muted hover:text-paper-ink text-sm font-bold"
              >
                ×
              </button>
            </div>

            {popover.mode === 'menu' && (
              <div className="flex flex-col gap-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'rename' })}
                  className="text-left px-3 py-2 rounded-input hover:bg-mint/40 font-medium"
                >
                  Rename
                </button>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'merge' })}
                  className="text-left px-3 py-2 rounded-input hover:bg-mint/40 font-medium"
                >
                  Merge into...
                </button>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'reassign' })}
                  className="text-left px-3 py-2 rounded-input hover:bg-mint/40 font-medium"
                >
                  Reassign this line...
                </button>
                {canUndo && onUndo && (
                  <button
                    type="button"
                    onClick={() => {
                      onUndo();
                      setPopover(null);
                    }}
                    className="text-left px-3 py-2 rounded-input hover:bg-mint/40 font-medium text-accent-deep border-t border-paper-line mt-1 pt-2.5"
                  >
                    Undo last change (Ctrl+Z)
                  </button>
                )}
              </div>
            )}

            {popover.mode === 'rename' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = renameInput.trim();
                  if (trimmed) onRenameSpeaker(popover.speakerId, trimmed);
                  setPopover(null);
                }}
                className="space-y-3"
              >
                <input
                  type="text"
                  aria-label="New speaker name"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') setPopover(null);
                  }}
                  autoFocus
                  maxLength={40}
                  className="select-text w-full rounded-input border border-paper-line px-3 py-2 text-sm text-paper-ink focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPopover(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm">
                    Save
                  </Button>
                </div>
              </form>
            )}

            {popover.mode === 'merge' && (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {canonicalSpeakers
                  .filter((s) => s.id !== popover.speakerId)
                  .map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => {
                        onMergeSpeaker(popover.speakerId, target.id);
                        setPopover(null);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-input hover:bg-mint/40 text-sm"
                    >
                      <SpeakerPill name={target.resolvedName} speakerId={target.id} colorIndex={target.color} />
                      <span className="text-xs font-mono text-paper-muted">{target.id}</span>
                    </button>
                  ))}
              </div>
            )}

            {popover.mode === 'reassign' && (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {canonicalSpeakers.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    onClick={() => {
                      onReassignLine(popover.segmentId, target.id);
                      setPopover(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-input hover:bg-mint/40 text-sm"
                  >
                    <SpeakerPill name={target.resolvedName} speakerId={target.id} colorIndex={target.color} />
                    <span className="text-xs font-mono text-paper-muted">{target.id}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Paper>
  );
}
