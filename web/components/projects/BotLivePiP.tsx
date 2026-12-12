'use client';

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BotSessionView, BotTranscriptSegment } from '@/lib/projects/api';
import { copyStylesToPiPDocument, waitForPiPFonts } from '@/components/recording/pipStyles';

export interface BotLivePiPHandle {
  open: () => Promise<boolean>;
  close: () => void;
}

const SPEAKER_COLORS = [
  'bg-sky-500/20 text-sky-300 border-sky-400/40',
  'bg-violet-500/20 text-violet-300 border-violet-400/40',
  'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
  'bg-amber-500/20 text-amber-300 border-amber-400/40',
  'bg-pink-500/20 text-pink-300 border-pink-400/40',
  'bg-rose-500/20 text-rose-300 border-rose-400/40'
];

function colorForSpeaker(speakerId: string, speaker: string): string {
  const key = speakerId || speaker;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return SPEAKER_COLORS[Math.abs(hash) % SPEAKER_COLORS.length];
}

function formatMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const BotLivePiP = forwardRef<
  BotLivePiPHandle,
  {
    bot: BotSessionView | null;
    segments: BotTranscriptSegment[];
    durationLabel: string;
    statusLabel: string;
    onStop: () => void;
    onClose: () => void;
  }
>(function BotLivePiP({ bot, segments, durationLabel, statusLabel, onStop, onClose }, ref) {
  const [pipWin, setPipWin] = useState<Window | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setPipWin((cur) => {
      if (cur && !cur.closed) cur.close();
      return null;
    });
  }, []);

  const open = useCallback(async (): Promise<boolean> => {
    if (pipWin && !pipWin.closed) {
      pipWin.focus();
      return true;
    }

    const win = window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
      };
    };

    try {
      let target: Window | null = null;
      if (win.documentPictureInPicture) {
        target = await win.documentPictureInPicture.requestWindow({
          width: 420,
          height: 340
        });
      } else {
        target = window.open('', 'vinxa_bot_live_pip', 'width=420,height=340,resizable=yes');
      }
      if (!target) return false;

      target.document.title = 'Vinxa Bot — Live Diarized Transcript';
      copyStylesToPiPDocument(document, target.document);
      await waitForPiPFonts(target.document);

      target.document.body.style.margin = '0';
      target.document.body.style.background = '#09090b';
      target.document.body.style.color = '#fafafa';
      target.document.body.innerHTML = '<div id="bot-pip-root" style="height:100vh"></div>';

      target.addEventListener('pagehide', () => {
        setPipWin(null);
        onClose();
      });

      setPipWin(target);
      return true;
    } catch {
      return false;
    }
  }, [pipWin, onClose]);

  useImperativeHandle(ref, () => ({ open, close }), [open, close]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [segments.length]);

  useEffect(() => {
    return () => {
      if (pipWin && !pipWin.closed) pipWin.close();
    };
  }, [pipWin]);

  if (!pipWin || pipWin.closed || !bot) return null;
  const mount = pipWin.document.getElementById('bot-pip-root');
  if (!mount) return null;

  const active =
    bot.status === 'joining' ||
    bot.status === 'waiting_admission' ||
    bot.status === 'joined' ||
    bot.status === 'reconnecting';

  return createPortal(
    <div className="flex flex-col h-full bg-zinc-950 text-zinc-100 font-sans select-none">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/90 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              bot.status === 'joined' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
            }`}
          />
          <span className="text-xs font-semibold truncate">{statusLabel}</span>
          {bot.joinedAt && (
            <span className="font-mono text-[11px] text-zinc-400">{durationLabel}</span>
          )}
        </div>
        {active && (
          <button
            type="button"
            onClick={onStop}
            className="rounded-full border border-rose-500/40 bg-rose-500/15 text-rose-300 px-2.5 py-1 text-[11px] font-bold hover:bg-rose-500/25 shrink-0"
          >
            Stop &amp; Leave
          </button>
        )}
      </div>

      {bot.participantsMeta.length > 0 && (
        <div className="px-3 py-1.5 border-b border-zinc-800/80 text-[11px] text-zinc-400 truncate shrink-0">
          Participants: <span className="text-zinc-200">{bot.participantsMeta.map((p) => p.name).join(', ')}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        {segments.length === 0 ? (
          <p className="text-xs text-zinc-400 italic py-4 text-center">
            Listening for speech… Live diarized captions will appear here as participants speak.
          </p>
        ) : (
          segments.map((seg) => (
            <div key={seg.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${colorForSpeaker(
                    seg.speakerId,
                    seg.speaker
                  )}`}
                >
                  {seg.speaker}
                </span>
                <span className="font-mono text-[10px] text-zinc-500">{formatMs(seg.startMs)}</span>
              </div>
              <p
                className={`text-xs leading-snug ${
                  seg.isFinal === false ? 'text-zinc-300 italic' : 'text-zinc-100'
                }`}
              >
                {seg.text}
              </p>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>
    </div>,
    mount
  );
});
