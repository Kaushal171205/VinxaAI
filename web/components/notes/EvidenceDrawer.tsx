'use client';

import React, { useEffect, useRef } from 'react';
import { SpeakerPill } from '@/src/ui';
import { EvidenceItem, PublicSegment, formatNotesMs } from './types';

export interface EvidenceDrawerProps {
  items: EvidenceItem[];
  activeIndex: number | null;
  segments: PublicSegment[];
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onOpenInTranscript: (atMs: number) => void;
}

export function EvidenceDrawer({
  items,
  activeIndex,
  segments,
  onClose,
  onChangeIndex,
  onOpenInTranscript
}: EvidenceDrawerProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const item = activeIndex !== null ? items[activeIndex] ?? null : null;

  useEffect(() => {
    if (!item) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key.toLowerCase() === 'j' && activeIndex !== null && activeIndex + 1 < items.length) {
        e.preventDefault();
        onChangeIndex(activeIndex + 1);
        return;
      }
      if (e.key.toLowerCase() === 'k' && activeIndex !== null && activeIndex > 0) {
        e.preventDefault();
        onChangeIndex(activeIndex - 1);
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input, select, [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      openerRef.current?.focus?.();
    };
  }, [item, activeIndex, items.length, onClose, onChangeIndex]);

  if (!item || activeIndex === null) return null;

  // Find closest segment and slice 3 before + matched + 3 after
  let matchIdx = 0;
  if (segments.length > 0) {
    let bestDiff = Math.abs(segments[0].startMs - item.atMs);
    for (let i = 1; i < segments.length; i++) {
      const diff = Math.abs(segments[i].startMs - item.atMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        matchIdx = i;
      }
    }
  }
  const contextStart = Math.max(0, matchIdx - 3);
  const contextEnd = Math.min(segments.length, matchIdx + 4);
  const contextSegs = segments.slice(contextStart, contextEnd);

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end items-end md:items-stretch bg-black/60 backdrop-blur-sm">
      <div
        className="absolute inset-0"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="evidence-drawer-title"
        className="relative z-10 w-full md:max-w-md max-h-[85vh] md:max-h-full bg-stage border-t md:border-t-0 md:border-l border-line rounded-t-card md:rounded-none p-5 sm:p-6 flex flex-col gap-4 overflow-y-auto shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-eyebrow text-accent">
              {item.kind === 'decision' ? 'Decision Evidence' : 'Action Item Evidence'}
            </span>
            <h3 id="evidence-drawer-title" className="text-base font-bold text-ink">
              {item.title}
            </h3>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Close evidence drawer"
            onClick={onClose}
            className="w-9 h-9 rounded-full border border-line bg-surface text-ink hover:bg-surface-2 flex items-center justify-center text-sm font-bold shrink-0"
          >
            ×
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-xs font-mono px-2.5 py-0.5 rounded-pill border ${
              item.verified
                ? 'bg-success-bg text-success border-success/30'
                : 'bg-warn-bg text-warn border-warn/40'
            }`}
          >
            {item.verified ? '✓ Verified' : '⚠ Not verified'}
          </span>
          <span className="font-mono text-xs px-2.5 py-0.5 rounded-pill bg-surface-2 text-accent border border-line">
            {formatNotesMs(item.atMs)}
          </span>
          <SpeakerPill name={item.speakerName} speakerId={item.speakerId} colorIndex={item.speakerColor} />
        </div>

        {!item.verified && item.unverifiedReason && (
          <p className="text-xs text-warn bg-warn-bg border border-warn/30 rounded-input px-3 py-2">
            {item.unverifiedReason}
          </p>
        )}

        {item.quote && (
          <blockquote className="rounded-2xl border border-line bg-surface p-3.5 text-sm italic text-ink border-l-4 border-l-accent">
            &ldquo;{item.quote}&rdquo;
          </blockquote>
        )}

        <div className="space-y-2 flex-1">
          <p className="text-xs font-bold uppercase tracking-eyebrow text-muted">
            Transcript Context
          </p>
          <div className="space-y-2">
            {contextSegs.map((seg, i) => {
              const isMatched = contextStart + i === matchIdx;
              return (
                <div
                  key={seg.seq}
                  className={`rounded-xl p-3 border text-xs space-y-1 ${
                    isMatched
                      ? 'bg-accent/15 border-accent text-ink'
                      : 'bg-surface border-line text-muted'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono">{formatNotesMs(seg.startMs)}</span>
                    <SpeakerPill name={seg.speaker} speakerId={seg.speakerId} colorIndex={seg.color} />
                  </div>
                  <p className="leading-relaxed text-ink">{seg.text}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="border-t border-line pt-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => onChangeIndex(activeIndex - 1)}
              className="rounded-pill border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-40"
            >
              ← Prev (K)
            </button>
            <button
              type="button"
              disabled={activeIndex + 1 >= items.length}
              onClick={() => onChangeIndex(activeIndex + 1)}
              className="rounded-pill border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-40"
            >
              Next (J) →
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onOpenInTranscript(item.atMs);
              onClose();
            }}
            className="rounded-pill bg-accent text-accent-ink px-3.5 py-1.5 text-xs font-bold"
          >
            Open in full transcript
          </button>
        </div>
      </div>
    </div>
  );
}
