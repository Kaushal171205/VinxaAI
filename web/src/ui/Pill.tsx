import React from 'react';

export interface PillProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: 'mint' | 'dark' | 'warn' | 'danger' | 'outline';
}

const PILL_TONES: Record<NonNullable<PillProps['tone']>, string> = {
  mint: 'bg-mint text-accent-deep',
  dark: 'bg-surface-2 text-ink border border-line',
  warn: 'bg-warn/20 text-warn border border-warn/40',
  danger: 'bg-danger/20 text-danger border border-danger/40',
  outline: 'bg-transparent text-ink border border-line-soft'
};

/**
 * Rounded-full status/label Pill. Props: `tone` ('mint' | 'dark' | 'warn' | 'danger' | 'outline').
 */
export function Pill({ tone = 'mint', className = '', ...rest }: PillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold ${PILL_TONES[tone]} ${className}`}
      {...rest}
    />
  );
}

export interface TagProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'outline' | 'dashed' | 'subtle';
}

const TAG_VARIANTS: Record<NonNullable<TagProps['variant']>, string> = {
  outline: 'border border-line-soft bg-surface/60 text-ink',
  dashed: 'border border-dashed border-line-soft text-muted',
  subtle: 'bg-surface-2 text-muted'
};

/**
 * Compact Tag badge for hero feature chips and inline labels. Props: `variant` ('outline' | 'dashed' | 'subtle').
 */
export function Tag({ variant = 'outline', className = '', ...rest }: TagProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-medium ${TAG_VARIANTS[variant]} ${className}`}
      {...rest}
    />
  );
}
