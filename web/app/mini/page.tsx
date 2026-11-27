'use client';

import React, { useState, useEffect } from 'react';
import { TranscriptEvent } from '@wrapup/shared';

export default function MiniWindowFallbackPage() {
  const [recordingTimeMs, setRecordingTimeMs] = useState(0);
  const [segments, setSegments] = useState<TranscriptEvent[]>([]);
  const [speakerOverrides, setSpeakerOverrides] = useState<Record<string, string>>({});
  const [channel, setChannel] = useState<BroadcastChannel | null>(null);

  useEffect(() => {
    const bc = new BroadcastChannel('wrapup_mini_channel');
    setChannel(bc);

    bc.onmessage = (event) => {
      if (event.data?.type === 'sync') {
        setRecordingTimeMs(event.data.recordingTimeMs || 0);
        setSegments(event.data.segments || []);
        setSpeakerOverrides(event.data.speakerOverrides || {});
      } else if (event.data?.type === 'close') {
        window.close();
      }
    };

    return () => {
      bc.close();
    };
  }, []);

  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const handleHighlight = () => {
    channel?.postMessage({ type: 'highlight' });
  };

  const handleStop = () => {
    channel?.postMessage({ type: 'stop' });
    window.close();
  };

  return (
    <main className="flex flex-col h-screen justify-between p-3 bg-neutral-950 text-white select-none">
      <div className="flex items-center justify-between border-b border-neutral-800 pb-2">
        <div className="flex items-center space-x-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500"></span>
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-rose-400">REC</span>
        </div>
        <div className="font-mono text-sm font-bold text-neutral-200 tabular-nums">
          {timeFormatted}
        </div>
      </div>

      <div className="flex-1 my-2 overflow-hidden flex flex-col justify-end space-y-1.5 text-xs">
        {segments.length === 0 ? (
          <p className="text-neutral-500 italic text-center py-4">Listening for speech...</p>
        ) : (
          segments.map((seg) => {
            const displayName = speakerOverrides[seg.speaker] || seg.speaker;
            return (
              <div key={seg.id} className="truncate">
                <span className="font-bold text-cyan-400 mr-1.5">[{displayName}]:</span>
                <span className={seg.isFinal ? 'text-neutral-200' : 'text-neutral-400 italic'}>
                  {seg.text}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center space-x-2 pt-2 border-t border-neutral-800">
        <button
          onClick={handleHighlight}
          className="flex-1 py-1.5 px-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/50 rounded text-xs font-bold flex items-center justify-center space-x-1"
        >
          <span>★</span>
          <span>Highlight</span>
        </button>
        <button
          onClick={handleStop}
          className="flex-1 py-1.5 px-2 bg-rose-600 hover:bg-rose-500 text-white rounded text-xs font-bold flex items-center justify-center space-x-1"
        >
          <span>■</span>
          <span>Stop</span>
        </button>
      </div>
    </main>
  );
}
