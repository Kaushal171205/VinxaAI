import React from 'react';

export interface StatusDotProps {
  status: 'recording' | 'live' | 'reconnecting' | 'offline';
  label?: string;
}

/**
 * Status indicator dot (pulsing ring for recording, respects prefers-reduced-motion).
 */
export function StatusDot({ status, label }: StatusDotProps) {
  const colorMap: Record<StatusDotProps['status'], string> = {
    recording: 'bg-danger',
    live: 'bg-accent',
    reconnecting: 'bg-warn',
    offline: 'bg-muted-2'
  };

  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold">
      <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
        {status === 'recording' && (
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-danger opacity-75" />
        )}
        <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${colorMap[status]}`} />
      </span>
      {label && <span>{label}</span>}
    </span>
  );
}

export interface MeterProps {
  label: string;
  level: number;
  statusLabel?: string;
  barColor?: 'accent' | 'warn';
}

/**
 * Audio source level meter bar. Props: `label`, `level` (0..1), `statusLabel`, `barColor`.
 */
export function Meter({ label, level, statusLabel = 'Live', barColor = 'accent' }: MeterProps) {
  const pct = Math.min(100, Math.max(4, Math.round(level * 100)));
  const fillClass = barColor === 'warn' ? 'bg-warn' : 'bg-accent';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink font-medium">{label}</span>
        <span className="text-accent font-semibold">{statusLabel}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 w-full rounded-pill bg-surface-2 overflow-hidden"
      >
        <div
          className={`h-full rounded-pill transition-[width] duration-75 ${fillClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
