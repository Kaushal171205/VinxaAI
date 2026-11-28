'use client';

import React from 'react';
import { AudioChannel } from '@wrapup/shared';

interface LevelMeterProps {
  channel: AudioChannel;
  label: string;
  level: number; // 0 to 100 or 0 to 1 float
  isActive?: boolean;
  isMuted?: boolean;
  statusText?: string;
  compact?: boolean;
}

export const LevelMeter: React.FC<LevelMeterProps> = ({
  channel,
  label,
  level,
  isActive = true,
  isMuted = false,
  statusText,
  compact = false
}) => {
  const isMic = channel === 'mic';
  // Normalize if level is 0-1 float
  const normalizedLevel = level <= 1 && level > 0 ? level * 100 : level;
  const clampedLevel = isMuted ? 0 : Math.max(0, Math.min(100, Math.round(normalizedLevel)));

  // Color gradient based on volume level
  const barColor = isMuted
    ? 'bg-rose-500/40'
    : clampedLevel > 80
    ? 'bg-rose-500'
    : clampedLevel > 50
    ? 'bg-amber-400'
    : isMic
    ? 'bg-emerald-400'
    : 'bg-cyan-400';

  if (compact) {
    return (
      <div className="flex flex-col space-y-1 min-w-[100px] select-none">
        <div className="flex justify-between items-center text-[11px] leading-tight">
          <span className="font-medium text-neutral-300 truncate">{label}</span>
          <span className={`font-mono text-[10px] ${isMuted ? 'text-rose-400 font-bold' : 'text-neutral-400'}`}>
            {isMuted ? 'MUTED' : isActive ? `${clampedLevel}%` : 'off'}
          </span>
        </div>
        <div className="h-1.5 w-full bg-neutral-950 rounded-full overflow-hidden border border-neutral-800 p-[1px]">
          <div
            className={`h-full rounded-full transition-all duration-75 ${barColor}`}
            style={{ width: `${!isMuted && isActive ? clampedLevel : 0}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="text-xl">{isMic ? '🎙️' : '🖥️'}</span>
          <div>
            <h3 className="font-semibold text-slate-100 text-base">{label}</h3>
            <p className="text-xs text-slate-400">
              Channel: <span className="font-mono text-slate-300">{channel}</span>
            </p>
          </div>
        </div>

        <div>
          {isActive ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              {statusText || 'Capturing'}
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-400 border border-slate-700">
              {statusText || 'Inactive'}
            </span>
          )}
        </div>
      </div>

      {/* Meter Bar */}
      <div className="space-y-1.5">
        <div className="flex justify-between items-center text-xs text-slate-400">
          <span>Signal Level</span>
          <span className="font-mono font-medium text-slate-200">
            {isActive ? `${clampedLevel}%` : '0%'}
          </span>
        </div>

        <div className="h-3 w-full bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800">
          <div
            className={`h-full rounded-full transition-all duration-75 ${barColor}`}
            style={{ width: `${isActive ? clampedLevel : 0}%` }}
          />
        </div>
      </div>
    </div>
  );
};
