'use client';

import React, { useState, useEffect } from 'react';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { PendingNamePrompt, ResolvedTranscriptLine } from '@/lib/store/useMeetingStore';

export default function MiniWindowFallbackPage() {
  const [recordingTimeMs, setRecordingTimeMs] = useState(0);
  const [lines, setLines] = useState<ResolvedTranscriptLine[]>([]);
  const [speakers, setSpeakers] = useState<Record<string, SpeakerRecord>>({});
  const [roster, setRoster] = useState<string[]>([]);
  const [pendingPrompts, setPendingPrompts] = useState<PendingNamePrompt[]>([]);
  const [channel, setChannel] = useState<BroadcastChannel | null>(null);

  useEffect(() => {
    const bc = new BroadcastChannel('wrapup_mini_channel');
    setChannel(bc);

    bc.onmessage = (event) => {
      if (event.data?.type === 'sync') {
        setRecordingTimeMs(event.data.recordingTimeMs || 0);
        setLines(event.data.lines || []);
        setSpeakers(event.data.speakers || {});
        setRoster(event.data.roster || []);
        setPendingPrompts(event.data.pendingPrompts || []);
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

  const activePrompt = pendingPrompts[0] ?? null;
  const usedNames = new Set(
    Object.values(speakers)
      .filter((s) => s.aliasOf === null && s.displayName?.trim())
      .map((s) => s.displayName!.trim().toLowerCase())
  );
  const canonicalTabCount = Object.values(speakers).filter(
    (s) => s.id.startsWith('tab:') && s.aliasOf === null
  ).length;
  const availableRoster = roster.filter((r) => !usedNames.has(r.trim().toLowerCase()));
  const existingNamed = Object.values(speakers)
    .filter(
      (s) =>
        s.aliasOf === null &&
        s.id !== activePrompt?.speakerId &&
        Boolean(s.displayName?.trim())
    )
    .map((s) => ({
      id: s.id,
      name: resolveSpeaker({ speakerId: s.id }, speakers).displayName
    }));
  const isRosterFull =
    roster.length > 0 &&
    (canonicalTabCount > roster.length || availableRoster.length === 0) &&
    existingNamed.length > 0;

  const handleHighlight = () => channel?.postMessage({ type: 'highlight' });
  const handleStop = () => {
    channel?.postMessage({ type: 'stop' });
    window.close();
  };
  const handleRename = (speakerId: SpeakerId, name: string) =>
    channel?.postMessage({ type: 'rename_speaker', speakerId, name });
  const handleMerge = (from: SpeakerId, into: SpeakerId) =>
    channel?.postMessage({ type: 'merge_speaker', from, into });
  const handleSkip = (speakerId: SpeakerId) =>
    channel?.postMessage({ type: 'skip_prompt', speakerId });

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
        {lines.length === 0 ? (
          <p className="text-neutral-500 italic text-center py-4">Listening for speech...</p>
        ) : (
          lines.map((line) => (
            <div key={line.id} className="truncate">
              <span className="font-bold text-cyan-400 mr-1.5">[{line.displayName}]:</span>
              <span className={line.isFinal ? 'text-neutral-200' : 'text-neutral-400 italic'}>
                {line.text}
              </span>
            </div>
          ))
        )}
      </div>

      {activePrompt && (
        <div className="mb-2 p-2 rounded-lg bg-neutral-900 border border-neutral-700 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-amber-300">
              {isRosterFull ? 'Already named?' : 'New voice detected'}
            </span>
            <button
              type="button"
              onClick={() => handleSkip(activePrompt.speakerId)}
              className="text-neutral-400 hover:text-white"
            >
              Skip
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {isRosterFull
              ? existingNamed.map((spk) => (
                  <button
                    key={spk.id}
                    type="button"
                    onClick={() => handleMerge(activePrompt.speakerId, spk.id)}
                    className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                  >
                    {spk.name}
                  </button>
                ))
              : availableRoster.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => handleRename(activePrompt.speakerId, name)}
                    className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                  >
                    {name}
                  </button>
                ))}
          </div>
        </div>
      )}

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
