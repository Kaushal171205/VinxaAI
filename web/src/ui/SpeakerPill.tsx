import React from 'react';
import { getSpeakerPalette } from './speakerPalette';

export interface SpeakerPillProps {
  name: string;
  speakerId?: string;
  colorIndex?: string | number | null;
  tentative?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  title?: string;
}

/**
 * Tinted speaker pill with colored dot + name (never color alone) and optional dashed "auto" tag.
 * Renders as a real `<button>` when `onClick` is provided.
 */
export function SpeakerPill({
  name,
  speakerId,
  colorIndex,
  tentative = false,
  onClick,
  className = '',
  title
}: SpeakerPillProps) {
  const palette = getSpeakerPalette(colorIndex, speakerId);
  const style: React.CSSProperties = {
    backgroundColor: palette.bgVar,
    color: palette.textVar
  };

  const inner = (
    <>
      <span
        aria-hidden="true"
        className="w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: palette.dotVar }}
      />
      <span className="truncate max-w-[120px] font-semibold">{name}</span>
      {tentative && (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-pill border border-dashed border-current/40 leading-none">
          auto
        </span>
      )}
    </>
  );

  const baseClasses = `inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs leading-tight ${className}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={style}
        title={title}
        className={`${baseClasses} hover:brightness-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
      >
        {inner}
      </button>
    );
  }

  return (
    <span style={style} title={title} className={baseClasses}>
      {inner}
    </span>
  );
}
