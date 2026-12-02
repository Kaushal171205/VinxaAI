'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { GapSegment, SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { ResolvedTranscriptLine } from '../../lib/store/useMeetingStore';
import { TranscriptLine } from './TranscriptLine';

interface TranscriptViewProps {
  lines: ResolvedTranscriptLine[];
  gaps?: GapSegment[];
  speakers: Record<string, SpeakerRecord>;
  canUndo: boolean;
  onRenameSpeaker: (speakerId: SpeakerId, newName: string) => void;
  onMergeSpeaker: (from: SpeakerId, into: SpeakerId) => void;
  onReassignLine: (segmentId: string, toSpeakerId: SpeakerId) => void;
  onUndo: () => void;
  highlightedTimeMs?: number | null;
  onLineRender?: (segmentId: string) => void;
}

type PopoverMode = 'menu' | 'rename' | 'merge' | 'reassign';

export function TranscriptView({
  lines,
  gaps = [],
  speakers,
  canUndo,
  onRenameSpeaker,
  onMergeSpeaker,
  onReassignLine,
  onUndo,
  highlightedTimeMs,
  onLineRender
}: TranscriptViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const [popover, setPopover] = useState<{
    segmentId: string;
    speakerId: SpeakerId;
    displayName: string;
    mode: PopoverMode;
  } | null>(null);
  const [renameInput, setRenameInput] = useState('');

  // Latest finalized text for aria-live polite announcements
  const latestFinalText = useMemo(() => {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].isFinal) return lines[i].text;
    }
    return '';
  }, [lines]);

  // Canonical speakers list for Merge / Reassign menus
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
    if (isAtBottom && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [lines, isAtBottom]);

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
      setRenameInput(displayName);
      setPopover({ segmentId, speakerId, displayName, mode: 'menu' });
    },
    []
  );

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (popover && renameInput.trim()) {
      onRenameSpeaker(popover.speakerId, renameInput.trim());
      setPopover(null);
    }
  };

  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-neutral-950 text-neutral-100">
      {/* Accessibility Polite Region for new final lines */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestFinalText}
      </div>

      {/* Transcript Scroll Area */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        tabIndex={0}
        aria-label="Live meeting transcript feed"
        className="flex-1 overflow-y-auto px-6 py-6 space-y-3 focus:outline-none"
      >
        {lines.length === 0 && gaps.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-neutral-500 space-y-3">
            <div className="w-10 h-10 rounded-full border border-neutral-800 flex items-center justify-center animate-pulse">
              <span className="w-2.5 h-2.5 rounded-full bg-neutral-600" />
            </div>
            <p className="text-base font-medium">Listening for speech...</p>
            <p className="text-xs text-neutral-600">
              Speak into your microphone or play audio in the shared meeting tab.
            </p>
          </div>
        ) : (
          [
            ...lines.map((l) => ({ kind: 'line' as const, sortMs: l.startMs, line: l })),
            ...gaps.map((g) => ({ kind: 'gap' as const, sortMs: g.startMs, gap: g }))
          ]
            .sort((a, b) => a.sortMs - b.sortMs)
            .map((item) => {
              if (item.kind === 'gap') {
                const fmt = (ms: number) => {
                  const sec = Math.floor(ms / 1000);
                  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
                };
                return (
                  <div
                    key={item.gap.id}
                    className="flex items-center justify-center py-1.5 text-xs font-mono text-neutral-500 select-none"
                  >
                    <span className="px-3 py-0.5 rounded-full bg-neutral-900 border border-neutral-800">
                      [audio interrupted {fmt(item.gap.startMs)}-{fmt(item.gap.endMs)}]
                    </span>
                  </div>
                );
              }
              const line = item.line;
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
                  isTargetHighlight={
                    Boolean(highlightedTimeMs) &&
                    Math.abs(line.startMs - (highlightedTimeMs ?? 0)) < 3000
                  }
                  onOpenPopover={handleOpenPopover}
                  onRender={onLineRender}
                />
              );
            })
        )}
      </div>

      {/* Floating "Jump to latest" button when user scrolls up */}
      {!isAtBottom && lines.length > 0 && (
        <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 z-20">
          <button
            onClick={scrollToBottom}
            type="button"
            className="flex items-center space-x-2 px-4 py-2 rounded-full bg-neutral-800/95 hover:bg-neutral-700 text-neutral-100 text-xs md:text-sm font-semibold shadow-2xl border border-neutral-600 backdrop-blur-md transition-all hover:scale-105 active:scale-95"
          >
            <span>↓ Jump to latest</span>
          </button>
        </div>
      )}

      {/* Speaker Action Popover: Rename, Merge into..., Reassign this line..., Undo */}
      {popover && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Speaker actions"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setPopover(null)}
        >
          <div
            className="bg-neutral-900 border border-neutral-700 rounded-xl p-5 w-full max-w-sm shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-800 pb-2.5">
              <h3 className="text-sm font-bold text-white">
                {popover.displayName}{' '}
                <span className="text-xs font-mono text-neutral-500">({popover.speakerId})</span>
              </h3>
              <button
                type="button"
                onClick={() => setPopover(null)}
                className="text-neutral-400 hover:text-white text-sm"
                aria-label="Close speaker menu"
              >
                ✕
              </button>
            </div>

            {popover.mode === 'menu' && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'rename' })}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
                >
                  Rename speaker...
                </button>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'merge' })}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
                >
                  Merge into...
                </button>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'reassign' })}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
                >
                  Reassign this line...
                </button>
                {canUndo && (
                  <button
                    type="button"
                    onClick={() => {
                      onUndo();
                      setPopover(null);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-amber-300 hover:bg-neutral-800 transition-colors"
                  >
                    Undo last change
                  </button>
                )}
              </div>
            )}

            {popover.mode === 'rename' && (
              <form onSubmit={handleRenameSubmit} className="space-y-3">
                <input
                  type="text"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  autoFocus
                  maxLength={40}
                  placeholder="e.g. Alex, Priya, Product Lead"
                  className="w-full px-3.5 py-2 rounded-lg bg-neutral-950 border border-neutral-700 text-white placeholder-neutral-500 text-sm focus:outline-none focus:border-cyan-500"
                />
                <div className="flex justify-end space-x-2">
                  <button
                    type="button"
                    onClick={() => setPopover({ ...popover, mode: 'menu' })}
                    className="px-3 py-1.5 text-xs text-neutral-400 hover:text-white"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={!renameInput.trim()}
                    className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50"
                  >
                    Save Everywhere
                  </button>
                </div>
              </form>
            )}

            {popover.mode === 'merge' && (
              <div className="space-y-2">
                <p className="text-xs text-neutral-400">
                  Merge all lines from <span className="text-white font-semibold">{popover.displayName}</span> into:
                </p>
                <div className="max-h-48 overflow-y-auto space-y-1">
                  {canonicalSpeakers
                    .filter((s) => s.id !== popover.speakerId)
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          onMergeSpeaker(popover.speakerId, s.id);
                          setPopover(null);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg text-sm text-neutral-200 hover:bg-neutral-800 flex items-center justify-between"
                      >
                        <span>{s.resolvedName}</span>
                        <span className="text-xs font-mono text-neutral-500">{s.id}</span>
                      </button>
                    ))}
                </div>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'menu' })}
                  className="text-xs text-neutral-400 hover:text-white"
                >
                  ← Back
                </button>
              </div>
            )}

            {popover.mode === 'reassign' && (
              <div className="space-y-2">
                <p className="text-xs text-neutral-400">Reassign this single line to:</p>
                <div className="max-h-48 overflow-y-auto space-y-1">
                  {canonicalSpeakers
                    .filter((s) => s.id !== popover.speakerId)
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          onReassignLine(popover.segmentId, s.id);
                          setPopover(null);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg text-sm text-neutral-200 hover:bg-neutral-800 flex items-center justify-between"
                      >
                        <span>{s.resolvedName}</span>
                        <span className="text-xs font-mono text-neutral-500">{s.id}</span>
                      </button>
                    ))}
                </div>
                <button
                  type="button"
                  onClick={() => setPopover({ ...popover, mode: 'menu' })}
                  className="text-xs text-neutral-400 hover:text-white"
                >
                  ← Back
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
