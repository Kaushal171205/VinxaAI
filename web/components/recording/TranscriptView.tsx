'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { TranscriptEvent } from '@wrapup/shared';

interface TranscriptViewProps {
  segments: TranscriptEvent[];
  speakerOverrides?: Record<string, string>;
  onRenameSpeaker?: (oldName: string, newName: string) => void;
  highlightedTimeMs?: number | null;
}

// Stable deterministic color palettes for speakers
const SPEAKER_PALETTES = [
  'bg-cyan-950/80 text-cyan-300 border-cyan-700/70 hover:bg-cyan-900/90',
  'bg-emerald-950/80 text-emerald-300 border-emerald-700/70 hover:bg-emerald-900/90',
  'bg-violet-950/80 text-violet-300 border-violet-700/70 hover:bg-violet-900/90',
  'bg-amber-950/80 text-amber-300 border-amber-700/70 hover:bg-amber-900/90',
  'bg-rose-950/80 text-rose-300 border-rose-700/70 hover:bg-rose-900/90',
  'bg-sky-950/80 text-sky-300 border-sky-700/70 hover:bg-sky-900/90',
  'bg-fuchsia-950/80 text-fuchsia-300 border-fuchsia-700/70 hover:bg-fuchsia-900/90'
];

function getSpeakerColorClass(speaker: string): string {
  let hash = 0;
  for (let i = 0; i < speaker.length; i++) {
    hash = (hash << 5) - hash + speaker.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % SPEAKER_PALETTES.length;
  return SPEAKER_PALETTES[index];
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TranscriptView({
  segments,
  speakerOverrides = {},
  onRenameSpeaker,
  highlightedTimeMs
}: TranscriptViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState('');

  // Latest finalized text for aria-live polite announcements
  const latestFinalText = useMemo(() => {
    const finals = segments.filter((s) => s.isFinal);
    return finals.length > 0 ? finals[finals.length - 1].text : '';
  }, [segments]);

  // Scroll detection: auto-scroll if at bottom, otherwise show "Jump to latest"
  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
    setIsAtBottom(distanceFromBottom < 70);
  };

  useEffect(() => {
    if (isAtBottom && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [segments, isAtBottom]);

  // Handle scroll to highlighted time when a moment is clicked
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

  const startRename = (speaker: string) => {
    const displayName = speakerOverrides[speaker] || speaker;
    setEditingSpeaker(speaker);
    setRenameInput(displayName);
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingSpeaker && renameInput.trim() && onRenameSpeaker) {
      onRenameSpeaker(editingSpeaker, renameInput.trim());
    }
    setEditingSpeaker(null);
  };

  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-neutral-950 text-neutral-100">
      {/* Accessibility Polite Region for assistive screen readers */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestFinalText}
      </div>

      {/* Transcript Scroll Area */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        tabIndex={0}
        aria-label="Live meeting transcript feed"
        className="flex-1 overflow-y-auto px-6 py-6 space-y-4 focus:outline-none"
      >
        {segments.length === 0 ? (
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
          segments.map((seg) => {
            const rawSpeaker = seg.speaker;
            const displayName = speakerOverrides[rawSpeaker] || rawSpeaker;
            const isInterim = !seg.isFinal;
            const colorClass = getSpeakerColorClass(displayName);
            const isTargetHighlight =
              highlightedTimeMs &&
              Math.abs(seg.startMs - highlightedTimeMs) < 3000;

            return (
              <div
                key={seg.id}
                data-tms={seg.startMs}
                className={`group flex items-start space-x-3.5 transition-colors p-2.5 rounded-lg ${
                  isTargetHighlight ? 'bg-amber-500/10 ring-1 ring-amber-500/40' : 'hover:bg-neutral-900/50'
                }`}
              >
                {/* Timestamp mm:ss */}
                <span className="font-mono text-xs md:text-sm font-semibold text-neutral-500 pt-0.5 select-none shrink-0 w-12 text-right tabular-nums">
                  [{formatTimestamp(seg.startMs)}]
                </span>

                {/* Speaker Color Chip (Click to Rename) */}
                <button
                  type="button"
                  onClick={() => startRename(rawSpeaker)}
                  title="Click to rename this speaker"
                  className={`shrink-0 inline-flex items-center space-x-1 text-xs md:text-sm font-bold px-2.5 py-0.5 rounded-md border shadow-sm transition-transform active:scale-95 ${colorClass}`}
                >
                  <span className="truncate max-w-[130px]">{displayName}</span>
                  <span className="text-[10px] opacity-0 group-hover:opacity-70 transition-opacity">✏️</span>
                </button>

                {/* Transcript Text Line */}
                <p
                  className={`flex-1 text-base md:text-lg leading-relaxed select-text ${
                    isInterim
                      ? 'text-neutral-400 italic'
                      : 'text-neutral-100 font-normal'
                  }`}
                >
                  {seg.text}
                  {isInterim && (
                    <span className="inline-block w-1.5 h-4 ml-1 bg-neutral-500 animate-pulse align-middle" />
                  )}
                </p>
              </div>
            );
          })
        )}
      </div>

      {/* Floating "Jump to latest" button when user scrolls up */}
      {!isAtBottom && segments.length > 0 && (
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

      {/* Speaker Rename Modal / Popover */}
      {editingSpeaker && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="bg-neutral-900 border border-neutral-700 rounded-xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white">Rename Speaker</h3>
            <p className="text-xs text-neutral-400">
              Update speaker name for{' '}
              <span className="text-cyan-400 font-semibold">{editingSpeaker}</span> across all
              transcript lines.
            </p>
            <form onSubmit={handleRenameSubmit} className="space-y-4">
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                autoFocus
                placeholder="e.g. Alex, Sarah, Product Lead"
                className="w-full px-3.5 py-2.5 rounded-lg bg-neutral-950 border border-neutral-700 text-white placeholder-neutral-500 text-sm focus:outline-none focus:border-cyan-500"
              />
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingSpeaker(null)}
                  className="px-3 py-1.5 text-xs text-neutral-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!renameInput.trim()}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors disabled:opacity-50"
                >
                  Save Everywhere
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
