'use client';

import React, { useState, useMemo } from 'react';
import { SpeakerPill } from '@/src/ui';
import { PublicSegment, formatNotesMs } from './types';

function highlightSearch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, i) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={i} className="bg-accent/30 text-ink rounded px-0.5">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export function TranscriptReadOnly({
  segments,
  highlightedSeq
}: {
  segments: PublicSegment[];
  highlightedSeq: number | null;
}) {
  const [query, setQuery] = useState('');
  const [scriptMode, setScriptMode] = useState<'hinglish' | 'original'>('hinglish');
  const [expanded, setExpanded] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter(
      (s) => s.text.toLowerCase().includes(q) || s.speaker.toLowerCase().includes(q)
    );
  }, [segments, query]);

  const showAll = expanded || query.trim().length > 0 || highlightedSeq !== null;
  const visible = showAll ? filtered : filtered.slice(0, 25);

  return (
    <section id="transcript" className="scroll-mt-32 space-y-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-ink">
          Transcript <span className="font-mono text-sm text-muted">({segments.length} lines)</span>
        </h2>

        <div className="no-print flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search transcript"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search transcript…"
            className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs text-ink placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-accent shadow-soft"
          />
          <button
            type="button"
            onClick={() => setScriptMode((m) => (m === 'hinglish' ? 'original' : 'hinglish'))}
            aria-label="Toggle Hinglish or Original script"
            className="rounded-pill border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"
          >
            <span className={scriptMode === 'hinglish' ? 'text-accent font-bold' : ''}>Hinglish</span>
            <span className="mx-1">|</span>
            <span className={scriptMode === 'original' ? 'text-accent font-bold' : ''}>Original</span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-5 text-sm text-muted">
          {segments.length === 0
            ? 'No transcript lines were captured for this meeting.'
            : `No transcript lines match "${query}".`}
        </div>
      ) : (
        <div className="rounded-card border border-line bg-surface divide-y divide-line/80 overflow-hidden shadow-soft print-expand">
          {visible.map((seg) => {
            const isHighlighted = highlightedSeq === seg.seq;
            return (
              <div
                key={seg.seq}
                id={`seg-${seg.seq}`}
                className={`px-4 sm:px-5 py-3.5 transition-colors duration-300 ${
                  isHighlighted ? 'bg-mint/70 ring-2 ring-inset ring-accent' : 'hover:bg-surface-2/60'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {formatNotesMs(seg.startMs)}
                  </span>
                  <SpeakerPill
                    name={seg.speaker}
                    speakerId={seg.speakerId}
                    colorIndex={seg.color}
                  />
                </div>
                <p className="text-sm sm:text-base text-ink leading-relaxed">
                  {highlightSearch(seg.text, query)}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {!showAll && filtered.length > 25 && (
        <div className="no-print flex justify-center">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="rounded-pill border border-line-soft bg-surface px-5 py-2 text-xs font-bold text-ink hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
          >
            Show full transcript ({filtered.length} lines)
          </button>
        </div>
      )}
    </section>
  );
}
