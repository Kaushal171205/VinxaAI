'use client';

import React, { useEffect, useState } from 'react';
import { ProjectSummary } from '@/lib/projects/api';

export function MoveMeetingsDialog({
  open,
  meetingCount,
  currentProjectId,
  projects,
  onClose,
  onConfirm
}: {
  open: boolean;
  meetingCount: number;
  currentProjectId: string | null;
  projects: ProjectSummary[];
  onClose: () => void;
  onConfirm: (targetProjectId: string | null) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const filtered = projects.filter(
    (p) =>
      !p.archivedAt &&
      p.id !== currentProjectId &&
      p.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  const handleSelect = async (targetId: string | null) => {
    setBusy(true);
    try {
      await onConfirm(targetId);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-card border border-line bg-surface p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="move-dialog-title" className="text-base font-bold text-ink">
            Shift {meetingCount} {meetingCount === 1 ? 'meeting' : 'meetings'} to…
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close move dialog"
            className="rounded-pill border border-line bg-surface-2 px-3 py-1 text-xs text-muted hover:text-ink"
          >
            Esc
          </button>
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects…"
          aria-label="Search destination projects"
          autoFocus
          className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
        />

        <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
          {currentProjectId !== null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSelect(null)}
              className="w-full text-left rounded-2xl border border-line bg-surface-2 hover:border-accent px-3.5 py-2.5 text-xs font-semibold text-ink flex items-center justify-between min-h-[44px]"
            >
              <span>Unassigned (no project)</span>
              <span className="text-muted">Shift here →</span>
            </button>
          )}

          {filtered.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={busy}
              onClick={() => void handleSelect(p.id)}
              className="w-full text-left rounded-2xl border border-line bg-surface-2 hover:border-accent px-3.5 py-2.5 text-xs font-semibold text-ink flex items-center justify-between gap-2 min-h-[44px]"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: `var(--spk-${(p.colorIndex % 8) + 1}-dot)` }}
                />
                <span className="truncate">{p.name}</span>
              </span>
              <span className="text-muted shrink-0">{p.meetingCount} meets</span>
            </button>
          ))}

          {filtered.length === 0 && currentProjectId === null && (
            <p className="text-xs text-muted py-4 text-center">No matching projects found.</p>
          )}
        </div>
      </div>
    </div>
  );
}
