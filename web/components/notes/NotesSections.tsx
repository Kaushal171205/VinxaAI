'use client';

import React from 'react';
import { ActionItem, Decision } from '@wrapup/shared';
import { SpeakerPill } from '@/src/ui';
import {
  ActionPushStatus,
  EvidenceItem,
  PublicMoment,
  SpeakerTalkStat,
  formatNotesMs
} from './types';

export function EmptyState({
  icon,
  message,
  actionLabel,
  onAction
}: {
  icon: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-line-soft bg-surface/50 px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="w-7 h-7 rounded-full bg-surface-2 border border-line-soft flex items-center justify-center text-xs text-accent">
          {icon}
        </span>
        <span>{message}</span>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="text-xs font-semibold text-accent hover:underline"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function SummaryCard({
  summary,
  durationMinutes,
  speakerCount,
  itemCount,
  talkStats
}: {
  summary: string;
  durationMinutes: number;
  speakerCount: number;
  itemCount: number;
  talkStats: SpeakerTalkStat[];
}) {
  return (
    <section id="summary" className="scroll-mt-32 rounded-card border border-line/90 bg-surface p-6 sm:p-7 space-y-5">
      <h2 className="text-lg font-bold tracking-tight text-ink">Summary</h2>
      <p className="text-base sm:text-[17px] leading-[1.7] text-ink/95 max-w-prose">
        {summary}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5">
          <span className="block text-[11px] uppercase tracking-wider text-muted">Duration</span>
          <span className="font-mono text-sm font-bold text-ink">{durationMinutes > 0 ? `${durationMinutes} min` : '<1 min'}</span>
        </div>
        <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5">
          <span className="block text-[11px] uppercase tracking-wider text-muted">Speakers</span>
          <span className="font-mono text-sm font-bold text-ink">{speakerCount}</span>
        </div>
        <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5">
          <span className="block text-[11px] uppercase tracking-wider text-muted">Items</span>
          <span className="font-mono text-sm font-bold text-ink">{itemCount}</span>
        </div>
      </div>

      {talkStats.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-muted">Talk time by speaker</div>
          <div className="h-2.5 w-full rounded-pill overflow-hidden flex bg-surface-2">
            {talkStats.map((st, idx) => (
              <div
                key={st.id}
                title={`${st.name}: ${st.percent}%`}
                style={{
                  width: `${st.percent}%`,
                  backgroundColor: `var(--spk-${(idx % 8) + 1}-dot)`
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-muted">
            {talkStats.map((st, idx) => (
              <span key={st.id} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: `var(--spk-${(idx % 8) + 1}-dot)` }}
                />
                <span className="text-ink font-medium">{st.name}</span>
                <span>{st.percent}%</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export const DecisionCard = React.memo(function DecisionCard({
  index,
  decision,
  speakerName,
  speakerId,
  speakerColor,
  verified,
  unverifiedReason,
  onOpenEvidence
}: {
  index: number;
  decision: Decision;
  speakerName: string;
  speakerId?: string;
  speakerColor?: string;
  verified: boolean;
  unverifiedReason?: string;
  onOpenEvidence: (item: EvidenceItem) => void;
}) {
  const numLabel = String(index + 1).padStart(2, '0');
  return (
    <div
      data-unverified={!verified ? 'true' : undefined}
      className="rounded-2xl border border-line bg-surface p-4 space-y-2.5 break-inside-avoid"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="font-mono text-xs font-bold text-accent pt-1 shrink-0">{numLabel}</span>
          <p className="text-base font-semibold text-ink leading-snug">{decision.text}</p>
        </div>
        <span
          className={`shrink-0 text-[11px] font-mono px-2.5 py-0.5 rounded-pill border ${
            verified
              ? 'bg-success-bg text-success border-success/30'
              : 'bg-warn-bg text-warn border-warn/40'
          }`}
        >
          {verified ? 'Verified' : 'Not verified'}
        </span>
      </div>

      {!verified && unverifiedReason && (
        <p className="text-xs text-warn pl-7">{unverifiedReason}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pl-7">
        <div className="flex flex-wrap items-center gap-2">
          <SpeakerPill name={speakerName} speakerId={speakerId} colorIndex={speakerColor} />
          <span className="font-mono text-xs px-2.5 py-0.5 rounded-pill bg-surface-2 text-accent border border-line">
            {formatNotesMs(decision.atMs)}
          </span>
        </div>
        <button
          type="button"
          onClick={() =>
            onOpenEvidence({
              kind: 'decision',
              index,
              title: decision.text,
              atMs: decision.atMs,
              quote: decision.quote,
              speakerName,
              speakerId,
              speakerColor,
              verified,
              unverifiedReason
            })
          }
          className="no-print text-xs font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Show evidence →
        </button>
      </div>
    </div>
  );
});

export const ActionItemRow = React.memo(function ActionItemRow({
  index,
  item,
  isOwner,
  checked,
  onToggleCheck,
  speakerColor,
  verified,
  unverifiedReason,
  pushStatus = 'draft',
  pushedKey,
  onOpenEvidence,
  onRetryPush
}: {
  index: number;
  item: ActionItem;
  isOwner: boolean;
  checked: boolean;
  onToggleCheck: (idx: number) => void;
  speakerColor?: string;
  verified: boolean;
  unverifiedReason?: string;
  pushStatus?: ActionPushStatus;
  pushedKey?: string;
  onOpenEvidence: (item: EvidenceItem) => void;
  onRetryPush?: (idx: number) => void;
}) {
  const ownerLabel = item.owner?.trim() || null;
  const dueLabel = item.due?.trim() || null;

  return (
    <div
      data-unverified={!verified ? 'true' : undefined}
      className="rounded-2xl border border-line bg-surface p-4 space-y-2.5 break-inside-avoid"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {isOwner && (
            <input
              type="checkbox"
              aria-label={`Select action item: ${item.task}`}
              checked={checked}
              onChange={() => onToggleCheck(index)}
              className="no-print mt-1 h-4 w-4 rounded border-line bg-surface-2 accent-[#2cc6d2] focus-visible:ring-2 focus-visible:ring-accent shrink-0"
            />
          )}
          <p className="text-base font-semibold text-ink leading-snug">{item.task}</p>
        </div>

        <span
          className={`shrink-0 text-[11px] font-mono px-2.5 py-0.5 rounded-pill border ${
            verified
              ? 'bg-success-bg text-success border-success/30'
              : 'bg-warn-bg text-warn border-warn/40'
          }`}
        >
          {verified ? 'Verified' : 'Not verified'}
        </span>
      </div>

      {!verified && unverifiedReason && (
        <p className="text-xs text-warn">{unverifiedReason}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {ownerLabel ? (
            <SpeakerPill
              name={ownerLabel}
              speakerId={item.ownerSpeakerId ?? undefined}
              colorIndex={speakerColor}
            />
          ) : (
            <span className="px-2.5 py-0.5 rounded-pill bg-surface-2 text-muted border border-line">
              Unassigned
            </span>
          )}
          <span className="px-2.5 py-0.5 rounded-pill bg-surface-2 text-muted border border-line">
            {dueLabel ?? 'No date stated'}
          </span>
          <span className="font-mono px-2.5 py-0.5 rounded-pill bg-surface-2 text-accent border border-line">
            {formatNotesMs(item.atMs)}
          </span>
          {pushStatus === 'sending' && <span className="text-accent">Sending…</span>}
          {pushStatus === 'sent' && pushedKey && (
            <a href={`#jira-${pushedKey}`} className="text-success font-mono hover:underline">
              Sent to {pushedKey}
            </a>
          )}
          {pushStatus === 'failed' && onRetryPush && (
            <button
              type="button"
              onClick={() => onRetryPush(index)}
              className="text-danger font-semibold hover:underline"
            >
              Push failed · Retry
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            onOpenEvidence({
              kind: 'action',
              index,
              title: item.task,
              atMs: item.atMs,
              quote: item.quote,
              speakerName: ownerLabel ?? 'Unassigned',
              speakerId: item.ownerSpeakerId ?? undefined,
              speakerColor,
              verified,
              unverifiedReason
            })
          }
          className="no-print font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Show evidence →
        </button>
      </div>
    </div>
  );
});

export function MomentsStrip({
  moments,
  onJumpToMs
}: {
  moments: PublicMoment[];
  onJumpToMs: (atMs: number) => void;
}) {
  if (moments.length === 0) {
    return (
      <EmptyState
        icon="★"
        message="No highlights yet. Press Alt+H during a recording to flag a moment."
      />
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {moments.map((m, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onJumpToMs(m.atMs)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-pill bg-warn-bg hover:brightness-110 border border-warn/40 text-xs sm:text-sm text-ink min-h-[40px]"
        >
          <span className="font-mono font-bold text-warn">{formatNotesMs(m.atMs)}</span>
          <span>{m.label}</span>
        </button>
      ))}
    </div>
  );
}
