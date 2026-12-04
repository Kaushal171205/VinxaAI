'use client';

import React from 'react';
import { SpeakerId } from '@wrapup/shared';
import { SpeakerPill } from '@/src/ui';

export const SPEAKER_PALETTES = [
  'bg-mint text-accent-deep border-paper-line',
  'bg-warn/20 text-paper-ink border-warn/40',
  'bg-accent/20 text-accent-deep border-accent/40'
];

export function getPaletteClass(colorIndex: string): string {
  const num = Number.parseInt(colorIndex, 10);
  if (Number.isFinite(num) && num >= 0) {
    return SPEAKER_PALETTES[num % SPEAKER_PALETTES.length];
  }
  return SPEAKER_PALETTES[0];
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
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
  tentative?: boolean;
  isMoment?: boolean;
  isTargetHighlight: boolean;
  onOpenPopover: (segmentId: string, speakerId: SpeakerId, displayName: string) => void;
  onRender?: (segmentId: string) => void;
}

/**
 * Memoized single transcript row (`64px | 160px | 1fr`).
 * Preserves per-line React.memo so speaker renames never re-render unrelated lines.
 */
export const TranscriptLine = React.memo(function TranscriptLine({
  id,
  startMs,
  text,
  isFinal,
  canonicalSpeakerId,
  displayName,
  colorIndex,
  tentative = false,
  isMoment = false,
  isTargetHighlight,
  onOpenPopover,
  onRender
}: TranscriptLineProps) {
  onRender?.(id);

  const isInterim = !isFinal;

  // Highlight newest 2-3 words of an interim line with soft mint background
  const renderText = () => {
    if (!isInterim) return text;
    const words = text.trim().split(/\s+/);
    if (words.length <= 2) {
      return (
        <span className="bg-mint text-paper-ink px-1.5 py-0.5 rounded-md not-italic font-medium">
          {text}
        </span>
      );
    }
    const head = words.slice(0, -2).join(' ');
    const tail = words.slice(-2).join(' ');
    return (
      <>
        <span>{head} </span>
        <span className="bg-mint text-paper-ink px-1.5 py-0.5 rounded-md not-italic font-medium">
          {tail}
        </span>
      </>
    );
  };

  return (
    <div
      data-tms={startMs}
      data-segment-id={id}
      data-speaker-id={canonicalSpeakerId}
      className={`group grid grid-cols-[64px_160px_1fr] items-start gap-3 px-5 py-3 transition-colors ${
        isTargetHighlight ? 'bg-warn/15 ring-1 ring-inset ring-warn/50' : 'hover:bg-mint/20'
      }`}
    >
      {/* Gutter: timestamp mm:ss + optional moment star */}
      <div className="flex items-center gap-1 pt-0.5 select-none">
        <span className="font-mono text-[15px] text-paper-muted tabular-nums">
          {formatTimestamp(startMs)}
        </span>
        {isMoment && (
          <span aria-label="Highlighted moment" title="Highlighted moment" className="text-warn text-xs">
            ★
          </span>
        )}
      </div>

      {/* SpeakerPill */}
      <div className="pt-0.5 min-w-0">
        <SpeakerPill
          name={displayName}
          speakerId={canonicalSpeakerId}
          colorIndex={colorIndex}
          tentative={tentative}
          onClick={
            isInterim
              ? undefined
              : () => onOpenPopover(id, canonicalSpeakerId, displayName)
          }
          title={
            isInterim
              ? 'Speaker finalizes when utterance completes'
              : 'Click to rename, merge, or reassign speaker'
          }
        />
      </div>

      {/* Transcript Text */}
      <p
        className={`text-[17px] xl:text-[20px] leading-[1.5] select-text ${
          isInterim ? 'text-paper-muted italic' : 'text-paper-ink font-normal'
        }`}
      >
        {renderText()}
      </p>
    </div>
  );
});
