'use client';

import React, { useEffect } from 'react';
import { SpeakerId, SpeakerRecord } from '@wrapup/shared';
import {
  PendingNamePrompt,
  ResolvedTranscriptLine,
  SpeakerSuggestion
} from '@/lib/store/useMeetingStore';
import { ConnectionState } from '@/lib/stream/StreamClient';
import { Button, StatusDot } from '@/src/ui';
import { TranscriptPanel } from './TranscriptPanel';
import { NamePromptCard } from './NamePromptCard';
import { useOwnerWindow } from './OwnerWindowContext';

export interface CompactMiniContentProps {
  recordingTimeMs: number;
  connectionState?: ConnectionState;
  lines: ResolvedTranscriptLine[];
  speakers: Record<string, SpeakerRecord>;
  roster: string[];
  pendingPrompts: PendingNamePrompt[];
  suggestions?: SpeakerSuggestion[];
  onRenameSpeaker: (speakerId: SpeakerId, name: string) => void;
  onMergeSpeaker: (from: SpeakerId, into: SpeakerId) => void;
  onSkipPrompt: (speakerId: SpeakerId) => void;
  onDismissSuggestion?: (key: string) => void;
  onHighlight: () => void;
  onStop: () => void;
}

export const CompactMiniContent = React.memo(function CompactMiniContent({
  recordingTimeMs,
  connectionState = 'live',
  lines,
  speakers,
  roster,
  pendingPrompts,
  suggestions = [],
  onRenameSpeaker,
  onMergeSpeaker,
  onSkipPrompt,
  onDismissSuggestion,
  onHighlight,
  onStop
}: CompactMiniContentProps) {
  const { ownerWindow } = useOwnerWindow();

  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  // Attach Alt+H highlight shortcut to the PiP/popup window so it works when PiP has focus
  useEffect(() => {
    if (!ownerWindow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        onHighlight();
      }
    };
    ownerWindow.addEventListener('keydown', onKeyDown);
    return () => ownerWindow.removeEventListener('keydown', onKeyDown);
  }, [ownerWindow, onHighlight]);

  const activePrompt = pendingPrompts[0] ? [pendingPrompts[0]] : [];

  return (
    <div className="flex flex-col h-full justify-between p-3 bg-stage text-ink select-none font-sans">
      {/* Header: REC dot + tiny Reconnecting dot + Timer */}
      <div className="flex items-center justify-between border-b border-line pb-2">
        <div className="flex items-center gap-2.5">
          <StatusDot status="recording" label="REC" />
          {connectionState === 'reconnecting' && (
            <StatusDot status="reconnecting" label="Reconnecting" />
          )}
        </div>
        <span className="font-mono text-sm font-bold text-ink tabular-nums">
          {timeFormatted}
        </span>
      </div>

      {/* Compact live transcript (last 3 lines, 15px, SpeakerPill + text only) */}
      <div className="flex-1 my-2 overflow-hidden flex flex-col justify-end">
        <TranscriptPanel
          variant="compact"
          lines={lines}
          speakers={speakers}
          onRenameSpeaker={onRenameSpeaker}
          onMergeSpeaker={onMergeSpeaker}
          onReassignLine={() => {}}
        />
      </div>

      {/* Max 1 compact name prompt at a time (roster chips only) */}
      {activePrompt.length > 0 && (
        <div className="mb-2">
          <NamePromptCard
            variant="compact"
            pendingPrompts={activePrompt}
            speakers={speakers}
            roster={roster}
            suggestions={suggestions}
            onRename={onRenameSpeaker}
            onMerge={onMergeSpeaker}
            onSkip={onSkipPrompt}
            onDismissSuggestion={onDismissSuggestion}
          />
        </div>
      )}

      {/* Footer: Highlight & Stop */}
      <div className="flex items-center gap-2 pt-2 border-t border-line">
        <button
          type="button"
          onClick={onHighlight}
          className="flex-1 rounded-pill bg-warn text-accent-ink py-1.5 px-3 text-xs font-bold hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Highlight
        </button>
        <Button variant="danger" size="sm" onClick={onStop} className="flex-1">
          Stop
        </Button>
      </div>
    </div>
  );
});
