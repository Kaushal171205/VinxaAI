'use client';

import React from 'react';
import { Moment } from '@wrapup/shared';

interface MomentsTimelineProps {
  moments: Moment[];
  onSelectMoment: (atMs: number) => void;
}

function formatMomentTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function MomentsTimeline({ moments, onSelectMoment }: MomentsTimelineProps) {
  if (moments.length === 0) {
    return (
      <div className="border-t border-neutral-800 bg-neutral-950/90 px-6 py-2.5 text-xs text-neutral-500 flex items-center justify-between select-none">
        <div className="flex items-center space-x-2">
          <span className="text-amber-400/80">★ Highlights:</span>
          <span>No moments bookmarked yet.</span>
        </div>
        <div className="text-[11px] text-neutral-600">
          Tip: Press <kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400 font-mono">Alt+H</kbd> to bookmark important discussion points.
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-neutral-800 bg-neutral-950 px-6 py-2.5 flex items-center space-x-3 select-none overflow-x-auto shadow-inner">
      <div className="shrink-0 flex items-center space-x-1.5 text-xs font-bold text-amber-400">
        <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
          <path d="M5 4a2 2 0 012-2h6a2 2 0 012 2v14l-5-2.5L5 18V4z" />
        </svg>
        <span>Moments ({moments.length}):</span>
      </div>

      <div className="flex items-center space-x-2 overflow-x-auto py-0.5">
        {moments.map((m) => (
          <button
            key={m.id}
            onClick={() => onSelectMoment(m.atMs)}
            type="button"
            title={`Jump to ${formatMomentTime(m.atMs)}: ${m.label}`}
            className="group shrink-0 inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-amber-950/60 hover:bg-amber-900/80 border border-amber-600/40 text-amber-200 text-xs font-medium transition-all hover:scale-105 active:scale-95 shadow-sm"
          >
            <span className="font-mono text-[11px] text-amber-400 font-bold">
              [{formatMomentTime(m.atMs)}]
            </span>
            <span className="truncate max-w-[140px] text-neutral-200 group-hover:text-white">
              {m.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
