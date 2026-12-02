'use client';

import React from 'react';
import { SpeakerId } from '@wrapup/shared';

export const SPEAKER_PALETTES = [
  'bg-cyan-950/80 text-cyan-300 border-cyan-700/70 hover:bg-cyan-900/90',
  'bg-emerald-950/80 text-emerald-300 border-emerald-700/70 hover:bg-emerald-900/90',
  'bg-violet-950/80 text-violet-300 border-violet-700/70 hover:bg-violet-900/90',
  'bg-amber-950/80 text-amber-300 border-amber-700/70 hover:bg-amber-900/90',
  'bg-rose-950/80 text-rose-300 border-rose-700/70 hover:bg-rose-900/90',
  'bg-sky-950/80 text-sky-300 border-sky-700/70 hover:bg-sky-900/90',
  'bg-fuchsia-950/80 text-fuchsia-300 border-fuchsia-700/70 hover:bg-fuchsia-900/90'
];

export function getPaletteClass(colorIndex: string): string {
  const num = Number.parseInt(colorIndex, 10);
  if (Number.isFinite(num) && num >= 0) {
    return SPEAKER_PALETTES[num % SPEAKER_PALETTES.length];
  }
  let hash = 0;
  for (let i = 0; i < colorIndex.length; i++) {
    hash = (hash << 5) - hash + colorIndex.charCodeAt(i);
    hash |= 0;
  }
  return SPEAKER_PALETTES[Math.abs(hash) % SPEAKER_PALETTES.length];
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export interface TranscriptLineProps {
  id: string;
  startMs: number;
  text: string;
  isFinal: boolean;
  canonicalSpeakerId: SpeakerId;
  displayName: string;
  colorIndex: string;
  isTargetHighlight: boolean;
  onOpenPopover: (segmentId: string, speakerId: SpeakerId, displayName: string) => void;
  onRender?: (segmentId: string) => void;
}

export const TranscriptLine = React.memo(function TranscriptLine({
  id,
  startMs,
  text,
  isFinal,
  canonicalSpeakerId,
  displayName,
  colorIndex,
  isTargetHighlight,
  onOpenPopover,
  onRender
}: TranscriptLineProps) {
  onRender?.(id);

  const isInterim = !isFinal;
  const colorClass = getPaletteClass(colorIndex);

  return (
    <div
      data-tms={startMs}
      data-segment-id={id}
      data-speaker-id={canonicalSpeakerId}
      className={`group flex items-start space-x-3.5 transition-colors p-2.5 rounded-lg ${
        isTargetHighlight ? 'bg-amber-500/10 ring-1 ring-amber-500/40' : 'hover:bg-neutral-900/50'
      }`}
    >
      {/* Timestamp mm:ss */}
      <span className="font-mono text-xs md:text-sm font-semibold text-neutral-500 pt-0.5 select-none shrink-0 w-12 text-right tabular-nums">
        [{formatTimestamp(startMs)}]
      </span>

      {/* Stable Per-Canonical-Speaker Color Chip */}
      <button
        type="button"
        disabled={isInterim}
        onClick={() => onOpenPopover(id, canonicalSpeakerId, displayName)}
        title={isInterim ? 'Speaker finalizes when utterance completes' : 'Click to rename, merge, or reassign speaker'}
        className={`shrink-0 inline-flex items-center space-x-1 text-xs md:text-sm font-bold px-2.5 py-0.5 rounded-md border shadow-sm transition-transform active:scale-95 ${colorClass} ${
          isInterim ? 'opacity-50 cursor-default' : ''
        }`}
      >
        <span className="truncate max-w-[140px]">{displayName}</span>
        {!isInterim && (
          <span className="text-[10px] opacity-0 group-hover:opacity-70 transition-opacity">▾</span>
        )}
      </button>

      {/* Transcript Text Line */}
      <p
        className={`flex-1 text-base md:text-lg leading-relaxed select-text ${
          isInterim ? 'text-neutral-400 italic' : 'text-neutral-100 font-normal'
        }`}
      >
        {text}
        {isInterim && (
          <span className="inline-block w-1.5 h-4 ml-1 bg-neutral-500 animate-pulse align-middle" />
        )}
      </p>
    </div>
  );
});
