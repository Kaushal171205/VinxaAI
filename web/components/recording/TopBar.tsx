'use client';

import React from 'react';
import { ConnectionState } from '@/lib/stream/StreamClient';
import { LevelMeter } from '@/components/LevelMeter';

interface TopBarProps {
  title: string;
  recordingTimeMs: number;
  connectionState: ConnectionState;
  latencyMs: number;
  micLevel: number;
  tabLevel: number;
  isMicMuted?: boolean;
  onToggleMicMute?: () => void;
  onHighlight: () => void;
  onPopOut: () => void;
  onStop: () => void;
}

export function TopBar({
  title,
  recordingTimeMs,
  connectionState,
  latencyMs,
  micLevel,
  tabLevel,
  isMicMuted = false,
  onToggleMicMute,
  onHighlight,
  onPopOut,
  onStop
}: TopBarProps) {
  // Format elapsed time as mm:ss
  const totalSeconds = Math.floor(recordingTimeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  // Latency display (e.g. "~0.9s")
  const latencyDisplay = latencyMs > 0 ? `~${(latencyMs / 1000).toFixed(1)}s` : '~0.8s';

  // Connection badge styling
  const connectionConfig = {
    live: {
      color: 'bg-emerald-500',
      text: 'Live Connected',
      pill: 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
    },
    connecting: {
      color: 'bg-amber-400',
      text: 'Connecting...',
      pill: 'bg-amber-950/70 border-amber-500/40 text-amber-300'
    },
    reconnecting: {
      color: 'bg-amber-500 animate-ping',
      text: 'Reconnecting...',
      pill: 'bg-amber-950/70 border-amber-500/40 text-amber-300'
    },
    closed: {
      color: 'bg-rose-500',
      text: 'Disconnected',
      pill: 'bg-rose-950/70 border-rose-500/40 text-rose-300'
    }
  }[connectionState] || {
    color: 'bg-neutral-500',
    text: connectionState,
    pill: 'bg-neutral-800 border-neutral-700 text-neutral-300'
  };

  return (
    <header className="border-b border-neutral-800 bg-neutral-950/95 backdrop-blur-md px-6 py-4 shadow-xl select-none">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Meeting Title & Status metadata */}
        <div className="flex items-center space-x-4 min-w-0">
          <div className="flex items-center space-x-3">
            {/* Animated Red REC indicator */}
            <div className="relative flex items-center justify-center h-4 w-4">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-600"></span>
            </div>
            <span className="text-xs font-black uppercase tracking-wider text-rose-400">REC</span>
          </div>

          <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white truncate max-w-xs md:max-w-md">
            {title}
          </h1>

          {/* Recording Timer mm:ss */}
          <div
            aria-label={`Recording duration: ${timeFormatted}`}
            className="font-mono text-xl md:text-2xl font-bold text-neutral-100 tabular-nums px-3 py-1 rounded-md bg-neutral-900 border border-neutral-800 shadow-inner"
          >
            {timeFormatted}
          </div>

          {/* Connection status pill */}
          <div
            className={`hidden sm:flex items-center space-x-2 text-xs font-medium px-3 py-1 rounded-full border shadow-sm ${connectionConfig.pill}`}
          >
            <span className={`inline-block w-2 h-2 rounded-full ${connectionConfig.color}`} />
            <span>{connectionConfig.text}</span>
          </div>

          {/* Latency badge */}
          <div className="hidden lg:flex items-center space-x-1.5 text-xs font-mono font-medium px-2.5 py-1 rounded-md bg-neutral-900 border border-neutral-800 text-neutral-300">
            <span className="text-neutral-500">lag</span>
            <span className="text-emerald-400">{latencyDisplay}</span>
          </div>
        </div>

        {/* Right: Audio Level Meters & Action Controls */}
        <div className="flex items-center space-x-3 md:space-x-4">
          {/* Dual Audio Level Meters */}
          <div className="hidden md:flex items-center space-x-3 bg-neutral-900/90 border border-neutral-800 px-3.5 py-1.5 rounded-lg shadow-inner">
            <LevelMeter channel="mic" level={micLevel} label="Your mic" compact={true} isActive={true} isMuted={isMicMuted} />
            <div className="h-6 w-px bg-neutral-800" />
            <LevelMeter channel="tab" level={tabLevel} label="Meeting audio" compact={true} isActive={true} />
          </div>

          {/* Mic Mute / Unmute Toggle Button */}
          {onToggleMicMute && (
            <button
              onClick={onToggleMicMute}
              type="button"
              className={`flex items-center space-x-1.5 px-3 py-2 text-xs md:text-sm font-semibold rounded-lg border transition-all shadow-sm active:scale-95 ${
                isMicMuted
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/60 hover:bg-rose-500/30 ring-1 ring-rose-500/50'
                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/20'
              }`}
              title={isMicMuted ? 'Unmute microphone (Press M)' : 'Mute microphone (Press M)'}
            >
              <span>{isMicMuted ? '🔇' : '🎙️'}</span>
              <span className="hidden sm:inline">{isMicMuted ? 'Mic Muted' : 'Mic Live'}</span>
              <kbd className={`hidden md:inline-block font-mono text-[10px] px-1 py-0.5 rounded border ${
                isMicMuted ? 'bg-rose-950/60 border-rose-500/40 text-rose-200' : 'bg-neutral-900 border-emerald-500/30 text-emerald-200'
              }`}>
                M
              </kbd>
            </button>
          )}

          {/* Pop out Mini Window button */}
          <button
            onClick={onPopOut}
            type="button"
            className="flex items-center space-x-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-700/80 transition-colors shadow-sm"
            title="Pop out mini floating window (Picture-in-Picture)"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
            <span className="hidden sm:inline">Pop out</span>
          </button>

          {/* Highlight Button with visible hotkey badge */}
          <button
            onClick={onHighlight}
            type="button"
            className="flex items-center space-x-2 px-3.5 py-2 text-xs md:text-sm font-semibold rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/40 transition-all hover:scale-[1.02] shadow-sm active:scale-[0.98]"
            title="Bookmark this moment (Alt+H or Ctrl+Shift+H)"
          >
            <svg className="w-4 h-4 text-amber-400" fill="currentColor" viewBox="0 0 20 20">
              <path d="M5 4a2 2 0 012-2h6a2 2 0 012 2v14l-5-2.5L5 18V4z" />
            </svg>
            <span>Highlight</span>
            <kbd className="hidden sm:inline-block font-mono text-[10px] px-1.5 py-0.5 rounded bg-neutral-900 border border-amber-500/30 text-amber-200">
              Alt+H
            </kbd>
          </button>

          {/* Big High-Contrast Stop Button */}
          <button
            onClick={onStop}
            type="button"
            className="flex items-center space-x-2 px-5 py-2 text-sm font-bold rounded-lg bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-950/60 transition-all hover:scale-[1.02] active:scale-[0.98] border border-rose-500"
          >
            <span className="w-2.5 h-2.5 rounded-sm bg-white" />
            <span>Stop Meeting</span>
          </button>
        </div>
      </div>
    </header>
  );
}
