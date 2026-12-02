'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { PendingNamePrompt, ResolvedTranscriptLine } from '@/lib/store/useMeetingStore';

interface MiniWindowProps {
  recordingTimeMs: number;
  lines: ResolvedTranscriptLine[];
  speakers: Record<string, SpeakerRecord>;
  roster: string[];
  pendingPrompts: PendingNamePrompt[];
  onRenameSpeaker: (speakerId: SpeakerId, name: string) => void;
  onMergeSpeaker: (from: SpeakerId, into: SpeakerId) => void;
  onSkipPrompt: (speakerId: SpeakerId) => void;
  isMicMuted?: boolean;
  onToggleMicMute?: () => void;
  onHighlight: () => void;
  onStop: () => void;
  isOpen: boolean;
  onClose: () => void;
}

export function MiniWindow({
  recordingTimeMs,
  lines,
  speakers,
  roster,
  pendingPrompts,
  onRenameSpeaker,
  onMergeSpeaker,
  onSkipPrompt,
  isMicMuted = false,
  onToggleMicMute,
  onHighlight,
  onStop,
  isOpen,
  onClose
}: MiniWindowProps) {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const fallbackWindowRef = useRef<Window | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);

  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const last3Lines = lines.slice(-3);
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

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const channel = new BroadcastChannel('wrapup_mini_channel');
    broadcastChannelRef.current = channel;

    channel.onmessage = (event) => {
      if (event.data?.type === 'highlight') {
        onHighlight();
      } else if (event.data?.type === 'stop') {
        onStop();
      } else if (event.data?.type === 'rename_speaker') {
        onRenameSpeaker(event.data.speakerId, event.data.name);
      } else if (event.data?.type === 'merge_speaker') {
        onMergeSpeaker(event.data.from, event.data.into);
      } else if (event.data?.type === 'skip_prompt') {
        onSkipPrompt(event.data.speakerId);
      }
    };

    return () => {
      channel.close();
      broadcastChannelRef.current = null;
    };
  }, [onHighlight, onStop, onRenameSpeaker, onMergeSpeaker, onSkipPrompt]);

  useEffect(() => {
    if (broadcastChannelRef.current) {
      broadcastChannelRef.current.postMessage({
        type: 'sync',
        recordingTimeMs,
        lines: last3Lines,
        speakers,
        roster,
        pendingPrompts
      });
    }
  }, [recordingTimeMs, last3Lines, speakers, roster, pendingPrompts]);

  const openPiP = useCallback(async () => {
    if (typeof window === 'undefined') return;

    const win = window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
      };
    };

    if ('documentPictureInPicture' in window && win.documentPictureInPicture) {
      try {
        const pip = await win.documentPictureInPicture.requestWindow({
          width: 380,
          height: 300
        });

        Array.from(document.styleSheets).forEach((sheet) => {
          try {
            if (sheet.cssRules) {
              const style = pip.document.createElement('style');
              style.textContent = Array.from(sheet.cssRules)
                .map((r) => r.cssText)
                .join('');
              pip.document.head.appendChild(style);
            }
          } catch {
            if (sheet.href) {
              const link = pip.document.createElement('link');
              link.rel = 'stylesheet';
              link.href = sheet.href;
              pip.document.head.appendChild(link);
            }
          }
        });

        pip.document.body.className = 'bg-neutral-950 text-white font-sans antialiased m-0 p-0 overflow-hidden';
        pip.addEventListener('pagehide', () => {
          setPipWindow(null);
          onClose();
        });

        setPipWindow(pip);
        return;
      } catch (err) {
        console.warn('[MiniWindow] Document PiP failed, falling back to window.open:', err);
      }
    }

    const popup = window.open(
      '/mini',
      'wrapup_mini',
      'width=380,height=300,resizable=yes,scrollbars=no,status=no'
    );
    fallbackWindowRef.current = popup;
  }, [onClose]);

  useEffect(() => {
    if (isOpen && !pipWindow && !fallbackWindowRef.current) {
      openPiP();
    } else if (!isOpen) {
      if (pipWindow) {
        pipWindow.close();
        setPipWindow(null);
      }
      if (fallbackWindowRef.current && !fallbackWindowRef.current.closed) {
        fallbackWindowRef.current.close();
        fallbackWindowRef.current = null;
      }
    }
  }, [isOpen, pipWindow, openPiP]);

  useEffect(() => {
    return () => {
      if (pipWindow) pipWindow.close();
      if (fallbackWindowRef.current && !fallbackWindowRef.current.closed) {
        fallbackWindowRef.current.close();
      }
    };
  }, [pipWindow]);

  if (!pipWindow) return null;

  return createPortal(
    <div className="flex flex-col h-full justify-between p-3 bg-neutral-950 text-white select-none">
      {/* Mini Header: REC dot + Timer */}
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

      {/* Last 3 transcript lines */}
      <div className="flex-1 my-2 overflow-hidden flex flex-col justify-end space-y-1.5 text-xs">
        {last3Lines.length === 0 ? (
          <p className="text-neutral-500 italic text-center py-4">Listening for speech...</p>
        ) : (
          last3Lines.map((line) => (
            <div key={line.id} className="truncate">
              <span className="font-bold text-cyan-400 mr-1.5">[{line.displayName}]:</span>
              <span className={line.isFinal ? 'text-neutral-200' : 'text-neutral-400 italic'}>
                {line.text}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Compact NamePromptCard (roster chips only) */}
      {activePrompt && (
        <div className="mb-2 p-2 rounded-lg bg-neutral-900 border border-neutral-700 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-amber-300">
              {isRosterFull ? 'Already named?' : 'New voice detected'}
            </span>
            <button
              type="button"
              onClick={() => onSkipPrompt(activePrompt.speakerId)}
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
                    onClick={() => onMergeSpeaker(activePrompt.speakerId, spk.id)}
                    className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                  >
                    {spk.name}
                  </button>
                ))
              : availableRoster.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => onRenameSpeaker(activePrompt.speakerId, name)}
                    className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                  >
                    {name}
                  </button>
                ))}
          </div>
        </div>
      )}

      {/* Mini Controls: Mute, Highlight & Stop */}
      <div className="flex items-center space-x-2 pt-2 border-t border-neutral-800">
        {onToggleMicMute && (
          <button
            onClick={onToggleMicMute}
            className={`py-1.5 px-2.5 rounded text-xs font-bold flex items-center justify-center space-x-1 border transition-colors ${
              isMicMuted
                ? 'bg-rose-500/30 hover:bg-rose-500/40 text-rose-200 border-rose-500'
                : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border-neutral-700'
            }`}
            title="Toggle Mic Mute"
          >
            <span>{isMicMuted ? '🔇' : '🎙️'}</span>
            <span>{isMicMuted ? 'Muted' : 'Mic'}</span>
          </button>
        )}
        <button
          onClick={onHighlight}
          className="flex-1 py-1.5 px-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/50 rounded text-xs font-bold flex items-center justify-center space-x-1"
        >
          <span>★</span>
          <span>Highlight</span>
        </button>
        <button
          onClick={onStop}
          className="flex-1 py-1.5 px-2 bg-rose-600 hover:bg-rose-500 text-white rounded text-xs font-bold flex items-center justify-center space-x-1"
        >
          <span>■</span>
          <span>Stop</span>
        </button>
      </div>
    </div>,
    pipWindow.document.body
  );
}
