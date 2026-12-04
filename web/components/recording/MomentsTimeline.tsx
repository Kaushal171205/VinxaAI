'use client';

import React from 'react';
import { GapSegment, Moment, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { ResolvedTranscriptLine } from '@/lib/store/useMeetingStore';
import { getSpeakerPalette } from '@/src/ui';

interface MomentsTimelineProps {
  moments: Moment[];
  lines?: ResolvedTranscriptLine[];
  gaps?: GapSegment[];
  speakers?: Record<string, SpeakerRecord>;
  totalDurationMs?: number;
  onSelectMoment: (atMs: number) => void;
  onViewAllHighlights?: () => void;
}

export function MomentsTimeline({
  moments,
  lines = [],
  gaps = [],
  speakers = {},
  onSelectMoment,
  onViewAllHighlights
}: MomentsTimelineProps) {
  const finalLines = lines.filter((l) => l.isFinal);
  const canonicalSpeakers = Object.values(speakers)
    .filter((s) => s.aliasOf === null)
    .sort((a, b) => a.firstSeenMs - b.firstSeenMs)
    .map((s) => ({
      id: s.id,
      name: resolveSpeaker({ speakerId: s.id }, speakers).displayName,
      palette: getSpeakerPalette(s.color, s.id)
    }));

  const maxMs = Math.max(
    1,
    finalLines[finalLines.length - 1]?.endMs ?? finalLines[finalLines.length - 1]?.startMs ?? 0,
    moments[moments.length - 1]?.atMs ?? 0
  );

  return (
    <div className="border-t border-paper-line bg-paper px-5 py-3 space-y-2.5">
      {/* Speaker-colored activity strip + gap blocks + amber highlight flags */}
      <div className="relative flex items-center gap-1 h-4 overflow-hidden">
        {finalLines.length === 0 ? (
          <div className="h-2 w-full rounded-pill bg-paper-line" />
        ) : (
          finalLines.slice(-24).map((line) => {
            const palette = getSpeakerPalette(line.colorIndex, line.canonicalSpeakerId);
            const hasMomentNearby = moments.some((m) => Math.abs(m.atMs - line.startMs) < 3000);
            const widthPct = Math.max(4, Math.min(18, Math.round(((line.endMs ?? line.startMs + 2000) - line.startMs) / maxMs * 100)));
            return (
              <React.Fragment key={line.id}>
                <button
                  type="button"
                  onClick={() => onSelectMoment(line.startMs)}
                  title={`${line.displayName}: ${line.text}`}
                  style={{ backgroundColor: palette.dotVar, width: `${widthPct}%` }}
                  className="h-2.5 rounded-pill min-w-[14px] hover:opacity-80 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
                {hasMomentNearby && (
                  <span aria-hidden="true" className="text-warn text-xs leading-none shrink-0">
                    ⚑
                  </span>
                )}
              </React.Fragment>
            );
          })
        )}
        {gaps.length > 0 && (
          <span className="h-2.5 w-4 rounded-pill bg-paper-line shrink-0" title="Audio gap" />
        )}
      </div>

      {/* Legend row + View all highlights */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-paper-muted">
          {canonicalSpeakers.map((spk) => (
            <span key={spk.id} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: spk.palette.dotVar }}
              />
              <span className="font-medium text-paper-ink">{spk.name}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1 text-paper-ink font-medium">
            <span className="text-warn" aria-hidden="true">★</span>
            <span>Highlights</span>
          </span>
        </div>

        {onViewAllHighlights && (
          <button
            type="button"
            onClick={onViewAllHighlights}
            className="rounded-pill border border-paper-line bg-paper px-3 py-1 text-xs font-semibold text-paper-ink hover:bg-mint/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            View all highlights →
          </button>
        )}
      </div>
    </div>
  );
}
