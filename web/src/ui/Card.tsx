import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: 'dark' | 'mint';
}

/**
 * Dark stage card (radius 20px) or mint highlight card. Props: `tone` ('dark' | 'mint').
 */
export function Card({ tone = 'dark', className = '', ...rest }: CardProps) {
  const toneClass =
    tone === 'mint'
      ? 'bg-mint/70 text-paper-ink border border-accent/20'
      : 'bg-surface text-ink border border-line shadow-soft';
  return <div className={`rounded-card ${toneClass} ${className}`} {...rest} />;
}

export type PaperProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * White content panel (radius 16px) for transcript, setup card, and notes.
 */
export function Paper({ className = '', ...rest }: PaperProps) {
  return (
    <div
      className={`rounded-card bg-paper text-paper-ink border border-paper-line shadow-card ${className}`}
      {...rest}
    />
  );
}

export type EyebrowProps = React.HTMLAttributes<HTMLParagraphElement>;

/**
 * Uppercase tracked eyebrow label (12px, 0.16em tracking, accent color, 700 weight).
 */
export function Eyebrow({ className = '', ...rest }: EyebrowProps) {
  return (
    <p
      className={`text-xs font-bold uppercase tracking-eyebrow text-accent ${className}`}
      {...rest}
    />
  );
}
