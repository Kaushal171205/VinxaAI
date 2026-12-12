'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, notFound } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import {
  BotSessionView,
  bulkMoveMeetingsApi,
  deleteMeetingApi,
  deleteProjectApi,
  fetchBotsApi,
  fetchProject,
  fetchProjectMeetings,
  fetchProjects,
  ProjectMeetingItem,
  ProjectSummary,
  regenerateAccessCodeApi,
  updateProjectApi
} from '@/lib/projects/api';
import { ProjectMeetingsTab } from '@/components/projects/ProjectMeetingsTab';
import { ProjectSettingsTab } from '@/components/projects/ProjectSettingsTab';
import { ProjectAskTab } from '@/components/projects/ProjectAskTab';
import { SendBotModal } from '@/components/projects/SendBotModal';
import { BotSessionBanner } from '@/components/projects/BotSessionBanner';

type TabKey = 'meetings' | 'overview' | 'ask' | 'settings';

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const rawId = params.id;
  const isUnassigned = rawId === 'unassigned';

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [allProjects, setAllProjects] = useState<ProjectSummary[]>([]);
  const [meetings, setMeetings] = useState<ProjectMeetingItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState(false);

  const [tab, setTab] = useState<TabKey>('meetings');
  const [sort, setSort] = useState<'recent' | 'oldest' | 'title'>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [botModalOpen, setBotModalOpen] = useState(false);
  const [bots, setBots] = useState<BotSessionView[]>([]);
  const [toast, setToast] = useState<{
    message: string;
    undoMove?: { meetingIds: string[]; previousProjectIds: Record<string, string | null> };
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [projList, meetingsData, projDetail, botsData] = await Promise.all([
        fetchProjects(false),
        fetchProjectMeetings(rawId, { sort, q: searchQuery, limit: 50, offset: 0 }),
        isUnassigned ? Promise.resolve(null) : fetchProject(rawId),
        isUnassigned ? Promise.resolve({ bots: [] }) : fetchBotsApi(rawId).catch(() => ({ bots: [] }))
      ]);
      setAllProjects(projList.projects);
      setMeetings(meetingsData.items);
      setTotal(meetingsData.total);
      if (projDetail) setProject(projDetail);
      setBots(botsData.bots);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 404 || e.status === 401) {
        setNotFoundErr(true);
      }
    } finally {
      setLoading(false);
    }
  }, [rawId, isUnassigned, sort, searchQuery]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (notFoundErr) {
    notFound();
  }

  const showToast = (
    message: string,
    undoMove?: { meetingIds: string[]; previousProjectIds: Record<string, string | null> }
  ) => {
    setToast({ message, undoMove });
    setTimeout(() => setToast(null), 5000);
  };

  const handleMoveMeetings = async (meetingIds: string[], targetProjectId: string | null) => {
    const res = await bulkMoveMeetingsApi(meetingIds, targetProjectId);
    const targetName = targetProjectId
      ? allProjects.find((p) => p.id === targetProjectId)?.name || 'project'
      : 'Unassigned';
    showToast(`Shifted ${res.movedCount} ${res.movedCount === 1 ? 'meeting' : 'meetings'} to ${targetName}`, {
      meetingIds,
      previousProjectIds: res.previousProjectIds
    });
    await loadAll();
  };

  const handleUndoMove = async () => {
    if (!toast?.undoMove) return;
    const { previousProjectIds } = toast.undoMove;
    const byPrev = new Map<string | null, string[]>();
    for (const [mId, prevProj] of Object.entries(previousProjectIds)) {
      const list = byPrev.get(prevProj) ?? [];
      list.push(mId);
      byPrev.set(prevProj, list);
    }
    for (const [prevProj, ids] of byPrev.entries()) {
      await bulkMoveMeetingsApi(ids, prevProj);
    }
    setToast(null);
    await loadAll();
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    await deleteMeetingApi(meetingId);
    showToast('Meeting deleted');
    await loadAll();
  };

  const handleRecordInProject = () => {
    if (typeof window !== 'undefined' && !isUnassigned && project) {
      sessionStorage.setItem(
        'wrapup_setup_prefill',
        JSON.stringify({ projectId: project.id, title: 'Project sync', userName: 'You', language: 'multi', roster: [] })
      );
    }
    router.push('/record');
  };

  const displayTitle = isUnassigned ? 'Unassigned Meetings' : project?.name ?? 'Loading…';

  return (
    <AppShell
      title={
        <span className="inline-flex items-center gap-2">
          <Link href="/projects" className="text-muted hover:text-ink font-medium">
            Projects
          </Link>
          <span className="text-muted-2">/</span>
          <span>{displayTitle}</span>
        </span>
      }
      subtitle={
        isUnassigned
          ? 'Meetings not yet assigned to any project'
          : project?.description || 'Project workspace & AI knowledge base'
      }
      headerActions={
        !isUnassigned && project ? (
          <div className="flex flex-wrap items-center gap-2">
            {project.role !== 'member' && (
              <>
                <button
                  type="button"
                  onClick={() => setBotModalOpen(true)}
                  className="rounded-pill border border-accent/40 bg-mint px-3.5 py-1.5 text-xs font-semibold text-accent-deep hover:bg-accent/15 min-h-[36px]"
                >
                  Send Vinxa Bot to Meet
                </button>
                <button
                  type="button"
                  onClick={handleRecordInProject}
                  className="rounded-pill bg-accent text-accent-ink px-3.5 py-1.5 text-xs font-semibold shadow-soft hover:bg-accent-deep min-h-[36px]"
                >
                  Record in project
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setTab('ask')}
              className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[36px]"
            >
              Ask project
            </button>
          </div>
        ) : undefined
      }
    >
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 rounded-pill border border-accent/40 bg-surface px-4 py-2 text-xs font-semibold text-ink shadow-card flex items-center gap-3"
        >
          <span>{toast.message}</span>
          {toast.undoMove && (
            <button
              type="button"
              onClick={() => void handleUndoMove()}
              className="text-accent font-bold hover:underline"
            >
              Undo
            </button>
          )}
        </div>
      )}

      <div className="border-b border-line bg-surface/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                {!isUnassigned && project && (
                  <span
                    aria-hidden="true"
                    className="w-3.5 h-3.5 rounded-full shrink-0"
                    style={{ backgroundColor: `var(--spk-${(project.colorIndex % 8) + 1}-dot)` }}
                  />
                )}
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
                  {displayTitle}
                </h1>
              </div>
              <p className="text-xs sm:text-sm text-muted">
                {isUnassigned
                  ? 'Meetings not yet assigned to any project. Shift them into a project or delete old recordings.'
                  : project?.description || 'No project description.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-muted">
              {!isUnassigned && project?.role === 'owner' && project.accessCode && (
                <div className="inline-flex items-center gap-2 rounded-pill border border-accent/30 bg-mint/70 px-3 py-1 text-ink">
                  <span className="text-[11px] font-sans text-muted">Access code:</span>
                  <span className="font-bold text-accent-deep">{project.accessCode}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(project.accessCode!);
                      showToast('Access code copied');
                    }}
                    className="font-sans text-[11px] font-semibold text-ink hover:text-accent underline"
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await regenerateAccessCodeApi(project.id);
                      setProject((p) => (p ? { ...p, accessCode: res.accessCode } : p));
                      showToast('Access code regenerated');
                    }}
                    className="font-sans text-[11px] text-muted hover:text-ink"
                  >
                    Rotate
                  </button>
                </div>
              )}
              {!isUnassigned && project?.role === 'member' && (
                <span className="rounded-pill border border-accent/30 bg-mint px-3 py-1 font-sans font-semibold text-accent-deep">
                  Shared member
                </span>
              )}
              <span className="rounded-pill border border-line bg-surface px-3 py-1 text-ink">
                {total} {total === 1 ? 'meeting' : 'meetings'}
              </span>
              {project && project.openActionItemCount > 0 && (
                <span className="rounded-pill border border-warn/30 bg-warn-bg px-3 py-1 text-warn">
                  {project.openActionItemCount} open actions
                </span>
              )}
            </div>
          </div>

          {!isUnassigned && (
            <nav aria-label="Project sections" className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'meetings', label: 'Meetings' },
                  { id: 'overview', label: 'Overview' },
                  { id: 'ask', label: 'Ask this project' },
                  ...(project?.role !== 'member' ? [{ id: 'settings' as const, label: 'Settings' }] : [])
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-pill px-4 py-1.5 text-xs font-semibold shrink-0 min-h-[36px] border transition-colors ${
                    tab === t.id
                      ? 'bg-accent text-accent-ink border-accent shadow-soft'
                      : 'bg-surface text-muted border-line hover:text-ink hover:bg-surface-2'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
        {!isUnassigned && (
          <BotSessionBanner
            bots={bots}
            onBotUpdated={(updated) =>
              setBots((prev) => prev.map((b) => (b.id === updated.id ? updated : b)))
            }
            onSessionCompleted={() => void loadAll()}
            onRetry={() => setBotModalOpen(true)}
          />
        )}

        {(tab === 'meetings' || isUnassigned) && (
          <ProjectMeetingsTab
            projectId={isUnassigned ? null : rawId}
            isOwner={isUnassigned || project?.role !== 'member'}
            meetings={meetings}
            total={total}
            loading={loading}
            sort={sort}
            searchQuery={searchQuery}
            projects={allProjects}
            onSortChange={setSort}
            onSearchChange={setSearchQuery}
            onMoveMeetings={handleMoveMeetings}
            onDeleteMeeting={handleDeleteMeeting}
            onCopyShareLink={async (token) => {
              const base =
                process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') || window.location.origin;
              const url = `${base}/share/${token}`;
              await navigator.clipboard.writeText(url);
              showToast('Share link copied');
            }}
            onLoadMore={async () => {
              const more = await fetchProjectMeetings(rawId, {
                sort,
                q: searchQuery,
                limit: 50,
                offset: meetings.length
              });
              setMeetings((prev) => [...prev, ...more.items]);
            }}
          />
        )}

        {tab === 'overview' && !isUnassigned && (
          <div className="rounded-card border border-line bg-surface p-8 text-center space-y-2">
            <h2 className="text-base font-bold text-ink">Project Overview</h2>
            <p className="text-xs text-muted">
              Cross-meeting rollups, decisions timeline, and participant stats arrive in Milestone P4.
            </p>
          </div>
        )}

        {tab === 'ask' && !isUnassigned && project && (
          <ProjectAskTab
            projectId={project.id}
            projectName={project.name}
            meetingCount={total}
            topSpeaker={meetings[0]?.speakers?.[0] ?? null}
            onViewMeetings={() => setTab('meetings')}
          />
        )}

        {tab === 'settings' && !isUnassigned && project && (
          <ProjectSettingsTab
            project={project}
            onUpdate={async (patch) => {
              const updated = await updateProjectApi(project.id, patch);
              setProject((prev) => (prev ? { ...prev, ...updated } : prev));
              await loadAll();
            }}
            onDelete={async (mode) => {
              await deleteProjectApi(project.id, mode);
              router.push('/projects');
            }}
          />
        )}
      </div>

      <SendBotModal
        open={botModalOpen}
        projects={allProjects}
        defaultProjectId={isUnassigned ? null : rawId}
        onClose={() => setBotModalOpen(false)}
        onStarted={(bot, deduplicated) => {
          setBots((prev) => [bot, ...prev.filter((b) => b.id !== bot.id)]);
          showToast(
            deduplicated
              ? 'Vinxa Bot is already active in this Google Meet'
              : 'Vinxa AI Notetaker is joining the meeting'
          );
          void loadAll();
        }}
      />
    </AppShell>
  );
}
