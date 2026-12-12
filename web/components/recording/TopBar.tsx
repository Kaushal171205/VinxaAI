'use client';

import React from 'react';
import { ConnectionState } from '@/lib/stream/StreamClient';
import { Button, Pill, StatusDot } from '@/src/ui';

interface TopBarProps {
  title: string;
  recordingTimeMs: number;
  connectionState: ConnectionState;
  latencyMs: number;
  micLevel: number;
  tabLevel: number;
  isMicMuted?: boolean;
  onToggleMicMute?: () => void;
  scriptMode?: 'hinglish' | 'original';
  onToggleScriptMode?: () => void;
  onToggleLatencyDebug?: () => void;
  onHighlight: () => void;
  onPopOut: () => void;
  onStop: () => void;
}

export function TopBar({
  title,
  recordingTimeMs,
  connectionState,
  latencyMs,
  isMicMuted = false,
  onToggleMicMute,
  scriptMode = 'hinglish',
  onToggleScriptMode,
  onToggleLatencyDebug,
  onHighlight,
  onPopOut,
  onStop
}: TopBarProps) {
  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  const latencyDisplay = latencyMs > 0 ? `~${(latencyMs / 1000).toFixed(1)}s lag` : '~0.9s lag';

  const statusTone =
    connectionState === 'live'
      ? 'dark'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'warn'
        : 'danger';

  const statusLabel =
    connectionState === 'live'
      ? 'Live'
      : connectionState === 'reconnecting'
        ? 'Reconnecting'
        : connectionState === 'connecting'
          ? 'Connecting'
          : 'Offline';

  return (
    <header className="w-full bg-surface border-b border-line px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-soft">
      {/* Left: REC dot, Title, Timer, Live tag, Latency tag */}
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        <StatusDot status="recording" />
        <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-ink truncate max-w-[260px]">
          {title || 'Untitled Meeting'}
        </h1>
        <span className="font-mono text-base font-bold text-ink tabular-nums">
          {timeFormatted}
        </span>
        <Pill tone={statusTone}>{statusLabel}</Pill>
        <button
          type="button"
          onClick={onToggleLatencyDebug}
          title="Toggle speaker latency details"
          className="rounded-pill border border-line-soft bg-surface px-3 py-1 text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {latencyDisplay}
        </button>
      </div>

      {/* Right: Hinglish|Original toggle, Mute, Pop out, Highlight, Stop */}
      <div className="flex flex-wrap items-center gap-2">
        {onToggleScriptMode && (
          <button
            type="button"
            onClick={onToggleScriptMode}
            className="rounded-pill bg-paper text-paper-ink px-3.5 py-1.5 text-xs font-semibold hover:bg-mint transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label="Toggle Hinglish or Original script"
          >
            <span className={scriptMode === 'hinglish' ? 'text-accent-deep font-bold' : 'text-paper-muted'}>
              Hinglish
            </span>
            <span className="mx-1.5 text-paper-muted">·</span>
            <span className={scriptMode === 'original' ? 'text-accent-deep font-bold' : 'text-paper-muted'}>
              Original
            </span>
          </button>
        )}

        {onToggleMicMute && (
          <Button
            variant={isMicMuted ? 'danger' : 'dark'}
            size="sm"
            onClick={onToggleMicMute}
            aria-pressed={isMicMuted}
          >
            {isMicMuted ? 'Mic muted' : 'Mic live'}
          </Button>
        )}

        <Button
          variant="mint"
          size="sm"
          onClick={onPopOut}
          title="Pop out floating Picture-in-Picture mini window"
        >
          Pop out
        </Button>

        <button
          type="button"
          onClick={onHighlight}
          title="Highlight this moment (Alt+H)"
          className="inline-flex items-center gap-1.5 rounded-pill bg-warn text-accent-ink px-4 py-1.5 text-xs font-bold hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span>Highlight</span>
          <span className="opacity-70">· Alt+H</span>
        </button>

        <Button variant="danger" size="md" onClick={onStop}>
          Stop
        </Button>
      </div>
    </header>
  );
}
