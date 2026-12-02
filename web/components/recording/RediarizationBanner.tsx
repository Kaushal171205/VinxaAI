'use client';

import React, { useState } from 'react';

export interface RediarizationProposalView {
  status: 'ready' | 'applied' | 'discarded';
  liveSpeakerCount: number;
  batchSpeakerCount: number;
  summaryText: string;
  durationMs: number;
  changes: Array<{
    segmentId: string;
    startMs: number;
    text: string;
    fromSpeakerId: string;
    toSpeakerId: string;
    fromDisplayName: string;
    toDisplayName: string;
    overlapConfidence: number;
  }>;
}

interface RediarizationBannerProps {
  proposal: RediarizationProposalView | null;
  onApply: () => Promise<void>;
  onDiscard: () => Promise<void>;
}

export function RediarizationBanner({
  proposal,
  onApply,
  onDiscard
}: RediarizationBannerProps) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!proposal || proposal.status !== 'ready' || proposal.changes.length === 0) {
    return null;
  }

  return (
    <div className="bg-cyan-950/40 border border-cyan-700/60 rounded-xl p-4 text-left space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-bold text-cyan-200">
            We found a more accurate speaker split. Review changes ({proposal.changes.length} lines)
          </p>
          <p className="text-xs text-cyan-300/80">{proposal.summaryText}</p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-xs font-semibold text-cyan-300 hover:text-white underline shrink-0"
        >
          {expanded ? 'Hide diff' : 'Review diff'}
        </button>
      </div>

      {expanded && (
        <div className="max-h-48 overflow-y-auto space-y-1.5 bg-neutral-950/80 rounded-lg p-3 border border-neutral-800 text-xs">
          {proposal.changes.map((c) => (
            <div key={c.segmentId} className="space-y-0.5">
              <div className="flex items-center space-x-2">
                <span className="text-rose-400 line-through">{c.fromDisplayName}</span>
                <span className="text-neutral-500">→</span>
                <span className="text-emerald-400 font-semibold">{c.toDisplayName}</span>
              </div>
              <p className="text-neutral-400 italic truncate">&ldquo;{c.text}&rdquo;</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-end space-x-2">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onDiscard();
            setBusy(false);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-400 hover:text-white"
        >
          Discard
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onApply();
            setBusy(false);
          }}
          className="px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold disabled:opacity-50"
        >
          Apply Changes
        </button>
      </div>
    </div>
  );
}
