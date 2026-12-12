'use client';

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle
} from 'react';
import { createPortal } from 'react-dom';
import { SpeakerId, SpeakerRecord } from '@wrapup/shared';
import {
  PendingNamePrompt,
  ResolvedTranscriptLine,
  SpeakerSuggestion
} from '@/lib/store/useMeetingStore';
import { ConnectionState } from '@/lib/stream/StreamClient';
import { copyStylesToPiPDocument, waitForPiPFonts } from './pipStyles';
import { OwnerWindowProvider } from './OwnerWindowContext';
import { CompactMiniContent } from './CompactMiniContent';

export interface MiniWindowHandle {
  open: (opts?: { allowPopupFallback?: boolean }) => Promise<boolean>;
}

export interface MiniWindowProps {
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
  isMicMuted?: boolean;
  onToggleMicMute?: () => void;
  onHighlight: () => void;
  onStop: () => void;
  isOpen: boolean;
  onClose: () => void;
  onPopupFallbackToast?: (message: string) => void;
  disablePiPForTest?: boolean;
}

export const MiniWindow = forwardRef<MiniWindowHandle, MiniWindowProps>(function MiniWindow(
  {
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
    isMicMuted = false,
    onToggleMicMute,
    onHighlight,
    onStop,
    isOpen,
    onClose,
    onPopupFallbackToast,
    disablePiPForTest = false
  },
  ref
) {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const fallbackWindowRef = useRef<Window | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const wasOpenRef = useRef(isOpen);

  const last3Lines = lines.slice(-3);

  // Sync BroadcastChannel for /mini popup fallback
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel('wrapup_mini_channel');
    bcRef.current = bc;

    bc.onmessage = (event) => {
      if (event.data?.type === 'highlight') onHighlight();
      else if (event.data?.type === 'stop') onStop();
      else if (event.data?.type === 'rename_speaker' && event.data.speakerId && event.data.name) {
        onRenameSpeaker(event.data.speakerId, event.data.name);
      } else if (event.data?.type === 'merge_speaker' && event.data.from && event.data.into) {
        onMergeSpeaker(event.data.from, event.data.into);
      } else if (event.data?.type === 'skip_prompt' && event.data.speakerId) {
        onSkipPrompt(event.data.speakerId);
      } else if (event.data?.type === 'dismiss_suggestion' && event.data.key) {
        onDismissSuggestion?.(event.data.key);
      } else if (event.data?.type === 'toggle_mic_mute') {
        onToggleMicMute?.();
      }
    };

    return () => {
      bc.close();
      bcRef.current = null;
    };
  }, [onHighlight, onStop, onRenameSpeaker, onMergeSpeaker, onSkipPrompt, onDismissSuggestion, onToggleMicMute]);

  useEffect(() => {
    if (bcRef.current && fallbackWindowRef.current && !fallbackWindowRef.current.closed) {
      bcRef.current.postMessage({
        type: 'sync',
        recordingTimeMs,
        connectionState,
        isMicMuted,
        lines: last3Lines,
        speakers,
        roster,
        pendingPrompts,
        suggestions
      });
    }
  }, [recordingTimeMs, connectionState, isMicMuted, last3Lines, speakers, roster, pendingPrompts, suggestions]);

  const openPiP = useCallback(
    async (opts?: { allowPopupFallback?: boolean }): Promise<boolean> => {
      if (typeof window === 'undefined') return false;
      if (pipWindow || (fallbackWindowRef.current && !fallbackWindowRef.current.closed)) {
        return true;
      }

      const win = window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
        };
      };

      if (!disablePiPForTest && 'documentPictureInPicture' in window && win.documentPictureInPicture) {
        try {
          const pip = await win.documentPictureInPicture.requestWindow({
            width: 380,
            height: 260
          });

          copyStylesToPiPDocument(document, pip.document);
          await waitForPiPFonts(pip.document, 300);

          pip.document.body.className = 'bg-stage text-ink font-sans antialiased m-0 p-0 overflow-hidden h-screen';

          const handleClose = () => {
            setPipWindow(null);
            onClose();
          };
          pip.addEventListener('pagehide', handleClose, { once: true });
          pip.addEventListener('unload', handleClose, { once: true });

          setPipWindow(pip);
          return true;
        } catch (err) {
          console.warn('[MiniWindow] Document PiP failed:', err);
        }
      }

      if (opts?.allowPopupFallback === false) {
        return false;
      }

      const popup = window.open(
        '/mini',
        'wrapup_mini',
        'width=380,height=260,resizable=yes,scrollbars=no,status=no'
      );
      if (!popup) {
        onPopupFallbackToast?.('Floating PiP blocked by browser — keep this tab open.');
        onClose();
        return false;
      }
      fallbackWindowRef.current = popup;
      onPopupFallbackToast?.('Floating PiP unavailable — opened mini popup window.');
      return true;
    },
    [disablePiPForTest, onClose, onPopupFallbackToast, pipWindow]
  );

  useImperativeHandle(ref, () => ({ open: openPiP }), [openPiP]);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (isOpen && !pipWindow && !fallbackWindowRef.current) {
      void openPiP();
    } else if (wasOpen && !isOpen) {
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
    <OwnerWindowProvider ownerDocument={pipWindow.document} ownerWindow={pipWindow}>
      <CompactMiniContent
        recordingTimeMs={recordingTimeMs}
        connectionState={connectionState}
        isMicMuted={isMicMuted}
        onToggleMicMute={onToggleMicMute}
        lines={lines}
        speakers={speakers}
        roster={roster}
        pendingPrompts={pendingPrompts}
        suggestions={suggestions}
        onRenameSpeaker={onRenameSpeaker}
        onMergeSpeaker={onMergeSpeaker}
        onSkipPrompt={onSkipPrompt}
        onDismissSuggestion={onDismissSuggestion}
        onHighlight={onHighlight}
        onStop={onStop}
      />
    </OwnerWindowProvider>,
    pipWindow.document.body
  );
});
