'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { SpeakerPill } from '@/src/ui';
import { PublicSpeaker } from './types';

export interface NotesAppBarProps {
  title: string;
  isOwner: boolean;
  onShareClick?: () => void;
  onCopyLink?: () => void;
  onCopyMarkdown?: () => void;
  onOpenPublicPage?: () => void;
  onPrint: () => void;
  hasShareLink?: boolean;
  project?: { id: string; name: string } | null;
}

export function NotesAppBar({
  title,
  isOwner,
  onShareClick,
  onCopyLink,
  onCopyMarkdown,
  onOpenPublicPage,
  onPrint,
  hasShareLink = false,
  project = null
}: NotesAppBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <div className="no-print sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur shadow-soft">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {isOwner ? (
            <Link
              href="/projects"
              className="inline-flex items-center gap-2 rounded-pill border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0"
            >
              <span
                aria-hidden="true"
                className="w-4 h-4 rounded-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white text-[10px] font-bold flex items-center justify-center"
              >
                W
              </span>
              <span>Workspace</span>
            </Link>
          ) : (
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink shrink-0"
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white text-[11px] font-bold flex items-center justify-center"
              >
                W
              </span>
              <span>WrapUp</span>
            </Link>
          )}
          <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-2 text-xs text-muted min-w-0">
            {isOwner && project ? (
              <>
                <Link href="/projects" className="hover:text-ink">
                  Projects
                </Link>
                <span aria-hidden="true">/</span>
                <Link href={`/projects/${project.id}`} className="hover:text-ink truncate max-w-[140px]">
                  {project.name}
                </Link>
              </>
            ) : (
              <span>Meetings</span>
            )}
            <span aria-hidden="true">/</span>
            <span className="text-ink font-medium truncate max-w-[260px]">{title}</span>
          </nav>
          {isOwner && (
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-pill bg-mint text-accent-deep border border-accent/20 shrink-0">
              Owner
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 relative">
          <ThemeToggle compact />
          {isOwner ? (
            <>
              <button
                type="button"
                onClick={onShareClick}
                className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-semibold shadow-soft hover:bg-accent-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[36px]"
              >
                Share
              </button>
              <div className="relative">
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  aria-haspopup="menu"
                  onClick={() => setMoreOpen((v) => !v)}
                  className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[36px]"
                >
                  More ▾
                </button>
                {moreOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-48 rounded-xl border border-line bg-surface shadow-card py-1.5 text-xs z-40"
                  >
                    {hasShareLink && onOpenPublicPage && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreOpen(false);
                          onOpenPublicPage();
                        }}
                        className="w-full text-left px-3.5 py-2 text-ink hover:bg-surface-2"
                      >
                        Open public page
                      </button>
                    )}
                    {onCopyMarkdown && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreOpen(false);
                          onCopyMarkdown();
                        }}
                        className="w-full text-left px-3.5 py-2 text-ink hover:bg-surface-2"
                      >
                        Copy as Markdown
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        onPrint();
                      }}
                      className="w-full text-left px-3.5 py-2 text-ink hover:bg-surface-2"
                    >
                      Download PDF
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {onCopyLink && (
                <button
                  type="button"
                  onClick={onCopyLink}
                  className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-bold hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Copy link
                </button>
              )}
              <button
                type="button"
                onClick={onPrint}
                className="rounded-pill border border-line-soft bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Print
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export interface TrustChipProps {
  verifiedCount: number;
  totalCount: number;
  onJumpToFirstUnverified?: () => void;
}

export function TrustChip({ verifiedCount, totalCount, onJumpToFirstUnverified }: TrustChipProps) {
  if (totalCount === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs px-3 py-1 rounded-pill bg-surface-2 text-muted border border-line">
        No items to verify
      </span>
    );
  }

  if (verifiedCount >= totalCount) {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs px-3 py-1 rounded-pill bg-success-bg text-success border border-success/30">
        ✓ All {totalCount} items verified
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onJumpToFirstUnverified}
      className="inline-flex items-center gap-1.5 font-mono text-xs px-3 py-1 rounded-pill bg-warn-bg text-warn border border-warn/40 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      ⚠ {verifiedCount} of {totalCount} verified
    </button>
  );
}

export interface NotesHeaderProps {
  isOwner: boolean;
  title: string;
  startedAt: string;
  durationMinutes: number;
  speakers: PublicSpeaker[];
  verifiedCount: number;
  totalCount: number;
  isShortMeeting: boolean;
  onJumpToFirstUnverified?: () => void;
  onViewTranscript?: () => void;
}

export function NotesHeader({
  isOwner,
  title,
  startedAt,
  durationMinutes,
  speakers,
  verifiedCount,
  totalCount,
  isShortMeeting,
  onJumpToFirstUnverified,
  onViewTranscript
}: NotesHeaderProps) {
  const canonicalSpeakers = speakers.filter((s) => !s.aliasOf);
  const formattedDate = new Date(startedAt).toLocaleDateString('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC'
  });

  return (
    <header className="border-b border-line bg-surface/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-bold uppercase tracking-eyebrow text-accent">
              {isOwner ? 'WrapUp · Meeting Workspace' : 'WrapUp · Shared notes'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink leading-tight">
              {title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span>{formattedDate}</span>
              <span aria-hidden="true">·</span>
              <span>{durationMinutes > 0 ? `${durationMinutes} min` : 'Under 1 min'}</span>
              <span aria-hidden="true">·</span>
              <span>{canonicalSpeakers.length || 1} speakers</span>
            </div>
          </div>

          <div className="shrink-0">
            <TrustChip
              verifiedCount={verifiedCount}
              totalCount={totalCount}
              onJumpToFirstUnverified={onJumpToFirstUnverified}
            />
          </div>
        </div>

        {canonicalSpeakers.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {canonicalSpeakers.map((s) => (
              <SpeakerPill
                key={s.id}
                name={s.displayName?.trim() || (s.id === 'mic:0' ? 'You' : `Speaker ${s.id.split(':')[1] ?? '1'}`)}
                speakerId={s.id}
                colorIndex={s.color}
              />
            ))}
          </div>
        )}

        {isShortMeeting && (
          <div className="rounded-2xl border border-info/30 bg-info-bg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-ink">
            <span>
              This was a short meeting ({durationMinutes > 0 ? `${durationMinutes} min` : '<1 min'}), so there are few or no decisions or action items to show.
            </span>
            {onViewTranscript && (
              <button
                type="button"
                onClick={onViewTranscript}
                className="text-xs font-bold text-accent hover:underline shrink-0"
              >
                View transcript →
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

export interface SectionNavItem {
  id: string;
  label: string;
  count?: number;
}

export function SectionNav({
  items,
  activeId
}: {
  items: readonly SectionNavItem[];
  activeId: string;
}) {
  return (
    <nav
      aria-label="Notes sections"
      className="no-print sticky top-14 z-20 border-b border-line bg-stage/95 backdrop-blur"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-2 overflow-x-auto text-xs font-semibold">
        {items.map((item) => {
          const active = activeId === item.id;
          return (
            <a
              key={item.id}
              href={`#${item.id}`}
              aria-current={active ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-pill shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[36px] ${
                active
                  ? 'bg-accent text-accent-ink font-bold'
                  : 'bg-surface text-muted hover:text-ink border border-line'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span className={`font-mono text-[11px] ${active ? 'opacity-80' : 'text-muted'}`}>
                  {item.count}
                </span>
              )}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
