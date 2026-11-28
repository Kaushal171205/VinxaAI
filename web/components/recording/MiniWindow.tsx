'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { TranscriptEvent } from '@wrapup/shared';

interface MiniWindowProps {
  recordingTimeMs: number;
  segments: TranscriptEvent[];
  speakerOverrides: Record<string, string>;
  isMicMuted?: boolean;
  onToggleMicMute?: () => void;
  onHighlight: () => void;
  onStop: () => void;
  isOpen: boolean;
  onClose: () => void;
}

export function MiniWindow({
  recordingTimeMs,
  segments,
  speakerOverrides,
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

  // Format mm:ss
  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const last3Segments = segments.slice(-3);

  // Initialize BroadcastChannel for fallback popup communication
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const channel = new BroadcastChannel('wrapup_mini_channel');
    broadcastChannelRef.current = channel;

    channel.onmessage = (event) => {
      if (event.data?.type === 'highlight') {
        onHighlight();
      } else if (event.data?.type === 'stop') {
        onStop();
      }
    };

    return () => {
      channel.close();
      broadcastChannelRef.current = null;
    };
  }, [onHighlight, onStop]);

  // Broadcast state updates to fallback window
  useEffect(() => {
    if (broadcastChannelRef.current) {
      broadcastChannelRef.current.postMessage({
        type: 'sync',
        recordingTimeMs,
        segments: last3Segments,
        speakerOverrides
      });
    }
  }, [recordingTimeMs, last3Segments, speakerOverrides]);

  // Handle open request
  const openPiP = useCallback(async () => {
    if (typeof window === 'undefined') return;

    // Feature detect documentPictureInPicture
    const win = window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
      };
    };

    if ('documentPictureInPicture' in window && win.documentPictureInPicture) {
      try {
        const pip = await win.documentPictureInPicture.requestWindow({
          width: 380,
          height: 260
        });

        // Copy styles into PiP document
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

    // Fallback: window.open with BroadcastChannel
    const popup = window.open(
      '/mini',
      'wrapup_mini',
      'width=380,height=260,resizable=yes,scrollbars=no,status=no'
    );
    fallbackWindowRef.current = popup;
  }, [onClose]);

  // Handle trigger from parent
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

  // Close automatically on meeting stop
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
        {last3Segments.length === 0 ? (
          <p className="text-neutral-500 italic text-center py-4">Listening for speech...</p>
        ) : (
          last3Segments.map((seg) => {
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
