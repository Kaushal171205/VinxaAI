'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, notFound } from 'next/navigation';
import {
  bulkMoveMeetingsApi,
  deleteMeetingApi,
  deleteProjectApi,
  fetchProject,
  fetchProjectMeetings,
  fetchProjects,
  ProjectMeetingItem,
  ProjectSummary,
  updateProjectApi
} from '@/lib/projects/api';
import { ProjectMeetingsTab } from '@/components/projects/ProjectMeetingsTab';
import { ProjectSettingsTab } from '@/components/projects/ProjectSettingsTab';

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
  const [toast, setToast] = useState<{
    message: string;
    undoMove?: { meetingIds: string[]; previousProjectIds: Record<string, string | null> };
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [projList, meetingsData, projDetail] = await Promise.all([
        fetchProjects(false),
        fetchProjectMeetings(rawId, { sort, q: searchQuery, limit: 50, offset: 0 }),
        isUnassigned ? Promise.resolve(null) : fetchProject(rawId)
      ]);
      setAllProjects(projList.projects);
      setMeetings(meetingsData.items);
      setTotal(meetingsData.total);
      if (projDetail) setProject(projDetail);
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
    <div className="min-h-screen bg-stage text-ink">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 rounded-pill border border-accent/50 bg-surface-2 px-4 py-2 text-xs font-semibold text-ink shadow-xl flex items-center gap-3"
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

      <header className="border-b border-line bg-stage/95 sticky top-0 z-20 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
            <Link href="/projects" className="text-muted hover:text-ink font-semibold shrink-0">
              ← Projects
            </Link>
            <span aria-hidden="true" className="text-muted">/</span>
            <span className="font-bold text-ink truncate">{displayTitle}</span>
          </nav>

          {!isUnassigned && project && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleRecordInProject}
                className="rounded-pill bg-accent text-accent-ink px-3.5 py-1.5 text-xs font-bold hover:brightness-105 min-h-[36px]"
              >
                Record in project
              </button>
              <button
                type="button"
                onClick={() => setTab('ask')}
                className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:border-accent min-h-[36px]"
              >
                Ask project
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="border-b border-line bg-stage">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2.5">
                {!isUnassigned && project && (
                  <span
                    aria-hidden="true"
                    className="w-3.5 h-3.5 rounded-full shrink-0"
                    style={{ backgroundColor: `var(--spk-${(project.colorIndex % 8) + 1}-dot)` }}
                  />
                )}
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
                  {displayTitle}
                </h1>
              </div>
              <p className="text-sm text-muted">
                {isUnassigned
                  ? 'Meetings not yet assigned to any project. Shift them into a project or delete old recordings.'
                  : project?.description || 'No project description.'}
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono text-muted">
              <span className="rounded-pill border border-line bg-surface px-3 py-1 text-ink">
                {total} {total === 1 ? 'meeting' : 'meetings'}
              </span>
              {project && project.openActionItemCount > 0 && (
                <span className="rounded-pill border border-warn/40 bg-warn-bg px-3 py-1 text-warn">
                  {project.openActionItemCount} open actions
                </span>
              )}
            </div>
          </div>

          {!isUnassigned && (
            <nav aria-label="Project sections" className="flex items-center gap-2 overflow-x-auto pb-1">
              {(
                [
                  { id: 'meetings', label: 'Meetings' },
                  { id: 'overview', label: 'Overview' },
                  { id: 'ask', label: 'Ask this project' },
                  { id: 'settings', label: 'Settings' }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-pill px-4 py-1.5 text-xs font-semibold shrink-0 min-h-[36px] border ${
                    tab === t.id
                      ? 'bg-accent text-accent-ink border-accent'
                      : 'bg-surface text-muted border-line hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        {(tab === 'meetings' || isUnassigned) && (
          <ProjectMeetingsTab
            projectId={isUnassigned ? null : rawId}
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
              const url = `${window.location.origin}/n/${token}`;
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

        {tab === 'ask' && !isUnassigned && (
          <div className="rounded-card border border-line bg-surface p-8 text-center space-y-2">
            <h2 className="text-base font-bold text-ink">Ask This Project</h2>
            <p className="text-xs text-muted">
              Project-wide hybrid RAG with citations and verification arrives in Milestone P3.
            </p>
          </div>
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
      </main>
    </div>
  );
}
