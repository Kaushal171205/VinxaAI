'use client';

import React, { useState } from 'react';

export interface SpeakerLatencyTraceRow {
  speakerKey: string;
  firstWordAudioMs: number;
  firstInterimAtMs: number | null;
  firstFinalAtMs: number | null;
  speakerHintEmittedAtMs: number | null;
  speakerNewEmittedAtMs: number | null;
  uiRenderedAtMs: number | null;
}

export function SpeakerLatencyDebugPanel({ traces }: { traces: SpeakerLatencyTraceRow[] }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border border-neutral-800 rounded-xl bg-neutral-900/90 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-neutral-300 hover:text-white"
      >
        <span className="font-mono font-semibold">Speaker Latency Debug ({traces.length})</span>
        <span className="text-[11px] text-neutral-500">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 overflow-x-auto">
          {traces.length === 0 ? (
            <p className="text-neutral-500">No speaker events recorded yet.</p>
          ) : (
            <table className="w-full text-left font-mono text-[11px] border-collapse">
              <thead>
                <tr className="text-neutral-500 border-b border-neutral-800">
                  <th className="py-1 pr-2">Speaker</th>
                  <th className="py-1 pr-2">Word0</th>
                  <th className="py-1 pr-2">Interim</th>
                  <th className="py-1 pr-2">Hint</th>
                  <th className="py-1 pr-2">Final</th>
                  <th className="py-1 pr-2">New</th>
                  <th className="py-1">UI</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((t) => (
                  <tr key={t.speakerKey} className="border-b border-neutral-800/50 text-neutral-300">
                    <td className="py-1 pr-2 text-cyan-300">{t.speakerKey}</td>
                    <td className="py-1 pr-2">{t.firstWordAudioMs}ms</td>
                    <td className="py-1 pr-2">{t.firstInterimAtMs ?? '—'}</td>
                    <td className="py-1 pr-2 text-amber-300">{t.speakerHintEmittedAtMs ?? '—'}</td>
                    <td className="py-1 pr-2">{t.firstFinalAtMs ?? '—'}</td>
                    <td className="py-1 pr-2 text-emerald-300">{t.speakerNewEmittedAtMs ?? '—'}</td>
                    <td className="py-1">{t.uiRenderedAtMs ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
