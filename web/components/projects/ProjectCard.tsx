'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ProjectSummary } from '@/lib/projects/api';

export function ProjectCard({
  project,
  onRename,
  onToggleArchive,
  onDeleteClick
}: {
  project: ProjectSummary;
  onRename: (project: ProjectSummary) => void;
  onToggleArchive: (project: ProjectSummary) => void;
  onDeleteClick: (project: ProjectSummary) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const dotVar = `var(--spk-${(project.colorIndex % 8) + 1}-dot)`;
  const lastDate = project.lastMeetingAt
    ? new Date(project.lastMeetingAt).toLocaleDateString('en-US', {
        dateStyle: 'medium',
        timeZone: 'UTC'
      })
    : 'No meetings yet';

  return (
    <article className="relative rounded-card border border-line bg-surface p-5 flex flex-col justify-between gap-4 shadow-soft hover:shadow-card hover:border-accent/40 transition-all">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <Link
            href={`/projects/${project.id}`}
            className="flex items-center gap-2.5 min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          >
            <span
              aria-hidden="true"
              className="w-3 h-3 rounded-full shrink-0"
              style={{ backgroundColor: dotVar }}
            />
            <h2 className="text-base font-bold text-ink truncate group-hover:text-accent">
              {project.name}
            </h2>
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            {project.role === 'member' && (
              <span className="rounded-pill border border-accent/30 bg-mint text-accent-deep px-2.5 py-0.5 text-[11px] font-semibold">
                Shared
              </span>
            )}
            {project.role !== 'member' && (
              <div className="relative">
                <button
                  type="button"
                  aria-label={`Actions for ${project.name}`}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="min-w-[32px] min-h-[32px] rounded-pill border border-line bg-surface-2 px-2.5 text-xs font-bold text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  …
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    onMouseLeave={() => setMenuOpen(false)}
                    className="absolute right-0 mt-1.5 w-40 rounded-xl border border-line bg-surface shadow-card py-1 z-20 text-xs"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onRename(project);
                      }}
                      className="w-full text-left px-3.5 py-2 text-ink hover:bg-surface"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onToggleArchive(project);
                      }}
                      className="w-full text-left px-3.5 py-2 text-ink hover:bg-surface"
                    >
                      {project.archivedAt ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onDeleteClick(project);
                      }}
                      className="w-full text-left px-3.5 py-2 text-danger hover:bg-danger-bg"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {project.description ? (
          <p className="text-xs text-muted line-clamp-2 leading-relaxed">{project.description}</p>
        ) : (
          <p className="text-xs text-muted/70 italic">No description</p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line/60 text-xs">
        <div className="flex items-center gap-2 text-muted">
          <span className="font-mono font-semibold text-ink">{project.meetingCount}</span>
          <span>{project.meetingCount === 1 ? 'meeting' : 'meetings'}</span>
          <span aria-hidden="true">·</span>
          <span>{lastDate}</span>
        </div>

        {project.openActionItemCount > 0 && (
          <span className="rounded-pill bg-warn-bg text-warn border border-warn/30 px-2.5 py-0.5 text-[11px] font-semibold">
            {project.openActionItemCount} open
          </span>
        )}
      </div>
    </article>
  );
}
