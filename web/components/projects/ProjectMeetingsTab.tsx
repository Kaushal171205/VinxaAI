'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { SpeakerPill } from '@/src/ui';
import { TrustChip } from '@/components/notes/NotesHeaderAndNav';
import { ProjectMeetingItem, ProjectSummary } from '@/lib/projects/api';
import { MoveMeetingsDialog } from './MoveMeetingsDialog';

function ShareStatusBadge({ status }: { status: ProjectMeetingItem['shareStatus'] }) {
  const styles: Record<ProjectMeetingItem['shareStatus'], string> = {
    active: 'bg-success-bg text-success border-success/30',
    expired: 'bg-warn-bg text-warn border-warn/40',
    revoked: 'bg-surface-2 text-muted border-line',
    none: 'bg-surface-2 text-muted border-line'
  };
  const labels: Record<ProjectMeetingItem['shareStatus'], string> = {
    active: 'Shared',
    expired: 'Expired',
    revoked: 'Revoked',
    none: 'Private'
  };
  return (
    <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-pill border ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

export function ProjectMeetingsTab({
  projectId,
  isOwner = true,
  meetings,
  total,
  loading,
  sort,
  searchQuery,
  projects,
  onSortChange,
  onSearchChange,
  onMoveMeetings,
  onDeleteMeeting,
  onCopyShareLink,
  onLoadMore
}: {
  projectId: string | null;
  isOwner?: boolean;
  meetings: ProjectMeetingItem[];
  total: number;
  loading: boolean;
  sort: 'recent' | 'oldest' | 'title';
  searchQuery: string;
  projects: ProjectSummary[];
  onSortChange: (next: 'recent' | 'oldest' | 'title') => void;
  onSearchChange: (q: string) => void;
  onMoveMeetings: (meetingIds: string[], targetProjectId: string | null) => Promise<void>;
  onDeleteMeeting: (meetingId: string) => Promise<void>;
  onCopyShareLink: (shareToken: string) => void;
  onLoadMore?: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [moveTargetIds, setMoveTargetIds] = useState<string[] | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const selectedList = Object.entries(selectedIds)
    .filter(([, v]) => v)
    .map(([id]) => id);

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAll = () => {
    if (selectedList.length === meetings.length && meetings.length > 0) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const m of meetings) next[m.id] = true;
      setSelectedIds(next);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteMeeting(id);
      setConfirmDeleteId(null);
      setSelectedIds((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Search & Sort Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search meetings by title…"
            aria-label="Search meetings"
            className="w-full rounded-pill border border-line bg-surface-2 px-4 py-2 text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          {isOwner && meetings.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="rounded-pill border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink min-h-[36px]"
            >
              {selectedList.length === meetings.length ? 'Clear all' : 'Select all'}
            </button>
          )}
          <label htmlFor="meetings-sort-select" className="text-muted">
            Sort
          </label>
          <select
            id="meetings-sort-select"
            value={sort}
            onChange={(e) => onSortChange(e.target.value as 'recent' | 'oldest' | 'title')}
            className="rounded-input border border-line bg-surface-2 px-3 py-1.5 text-xs text-ink"
          >
            <option value="recent">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>

      {/* Loading / Empty / List */}
      {loading && meetings.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-card border border-line bg-surface animate-pulse" />
          ))}
        </div>
      ) : meetings.length === 0 ? (
        <div className="rounded-card border border-dashed border-line-soft bg-surface/60 p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-ink">
            {searchQuery.trim() ? 'No meetings match your search.' : 'No meetings yet.'}
          </p>
          <p className="text-xs text-muted">
            {searchQuery.trim()
              ? 'Try clearing the search filter.'
              : 'Record a meeting in this project or shift existing meetings here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {meetings.map((m) => {
            const dateStr = new Date(m.startedAt).toLocaleDateString('en-US', {
              dateStyle: 'medium',
              timeZone: 'UTC'
            });
            const isSelected = Boolean(selectedIds[m.id]);
            const isDeleting = confirmDeleteId === m.id;

            return (
              <article
                key={m.id}
                className={`rounded-card border p-4 sm:p-5 transition-colors space-y-3 ${
                  isSelected ? 'border-accent bg-surface-2/80' : 'border-line bg-surface'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {isOwner && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${m.title}`}
                        checked={isSelected}
                        onChange={() => toggleOne(m.id)}
                        className="mt-1 h-4 w-4 rounded border-line bg-surface-2 accent-[#2cc6d2] shrink-0"
                      />
                    )}
                    <div className="space-y-1 min-w-0">
                      <Link
                        href={`/meetings/${m.id}/done`}
                        className="text-base font-bold text-ink hover:text-accent block truncate"
                      >
                        {m.title}
                      </Link>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                        <span>{dateStr}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.durationMinutes > 0 ? `${m.durationMinutes} min` : '<1 min'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.decisionsCount} decisions</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.actionsCount} actions</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {m.source === 'bot' && (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-pill border border-accent/40 bg-accent/15 text-accent">
                        Vinxa Bot
                      </span>
                    )}
                    <TrustChip
                      verifiedCount={m.trustSummary.verifiedCount}
                      totalCount={m.trustSummary.totalCount}
                    />
                    <ShareStatusBadge status={m.shareStatus} />
                  </div>
                </div>

                {m.speakers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-7">
                    {m.speakers.map((spk, idx) => (
                      <SpeakerPill key={`${m.id}-${idx}`} name={spk} colorIndex={String(idx + 1)} />
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line/60 pl-7">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/meetings/${m.id}/done`}
                      className="rounded-pill bg-accent text-accent-ink px-3.5 py-1.5 text-xs font-bold hover:brightness-105 min-h-[36px] inline-flex items-center"
                    >
                      Open notes
                    </Link>
                    {m.shareToken && m.shareStatus === 'active' && (
                      <button
                        type="button"
                        onClick={() => onCopyShareLink(m.shareToken!)}
                        className="rounded-pill border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-ink hover:border-accent min-h-[36px]"
                      >
                        Copy share link
                      </button>
                    )}
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setMoveTargetIds([m.id])}
                        className="rounded-pill border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-ink hover:border-accent min-h-[36px]"
                      >
                        Shift to…
                      </button>
                    )}
                    {isOwner && projectId !== null && (
                      <button
                        type="button"
                        onClick={() => void onMoveMeetings([m.id], null)}
                        className="rounded-pill border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink min-h-[36px]"
                      >
                        Remove from project
                      </button>
                    )}
                  </div>

                  {isOwner && (!isDeleting ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(m.id)}
                      className="rounded-pill border border-danger/30 bg-danger-bg px-3 py-1.5 text-xs font-semibold text-danger hover:brightness-110 min-h-[36px]"
                    >
                      Delete
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-danger font-semibold">Delete permanently?</span>
                      <button
                        type="button"
                        disabled={deletingId === m.id}
                        onClick={() => void handleConfirmDelete(m.id)}
                        className="rounded-pill bg-danger text-white px-3 py-1 text-xs font-bold min-h-[32px]"
                      >
                        {deletingId === m.id ? 'Deleting…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-pill border border-line px-2.5 py-1 text-xs text-muted hover:text-ink min-h-[32px]"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}

          {meetings.length < total && onLoadMore && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onLoadMore}
                className="rounded-pill border border-line bg-surface px-5 py-2 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[40px]"
              >
                Load more ({meetings.length} of {total})
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sticky Bulk Action Bar */}
      {selectedList.length > 0 && (
        <div className="sticky bottom-4 z-30 rounded-card border border-accent/50 bg-surface-2 px-4 py-3 shadow-2xl flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold text-ink">
            {selectedList.length} {selectedList.length === 1 ? 'meeting' : 'meetings'} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMoveTargetIds(selectedList)}
              className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-bold min-h-[36px]"
            >
              Shift selected…
            </button>
            {projectId !== null && (
              <button
                type="button"
                onClick={async () => {
                  await onMoveMeetings(selectedList, null);
                  setSelectedIds({});
                }}
                className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink min-h-[36px]"
              >
                Remove from project
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds({})}
              className="rounded-pill border border-line px-3 py-1.5 text-xs text-muted hover:text-ink min-h-[36px]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <MoveMeetingsDialog
        open={moveTargetIds !== null}
        meetingCount={moveTargetIds?.length ?? 0}
        currentProjectId={projectId}
        projects={projects}
        onClose={() => setMoveTargetIds(null)}
        onConfirm={async (targetProjectId) => {
          if (!moveTargetIds) return;
          await onMoveMeetings(moveTargetIds, targetProjectId);
          setSelectedIds({});
        }}
      />
    </div>
  );
}
