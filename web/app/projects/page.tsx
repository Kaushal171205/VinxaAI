'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import {
  BotSessionView,
  createProjectApi,
  deleteProjectApi,
  fetchBotsApi,
  fetchProjects,
  joinProjectByCodeApi,
  ProjectSummary,
  restoreWorkspaceKeyApi,
  UnassignedSummary,
  updateProjectApi
} from '@/lib/projects/api';
import { ProjectCard } from '@/components/projects/ProjectCard';
import { SendBotModal } from '@/components/projects/SendBotModal';
import { BotSessionBanner } from '@/components/projects/BotSessionBanner';

export default function ProjectsHomePage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [unassigned, setUnassigned] = useState<UnassignedSummary>({
    meetingCount: 0,
    lastMeetingAt: null,
    openActionItemCount: 0
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Create / Rename modal state
  const [formMode, setFormMode] = useState<'create' | { project: ProjectSummary } | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [colorInput, setColorInput] = useState(0);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [deleteMode, setDeleteMode] = useState<'unassign' | 'deleteMeetings'>('unassign');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Restore workspace panel
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreKey, setRestoreKey] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  // Join by access code panel
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinMsg, setJoinMsg] = useState<string | null>(null);

  // Bot sessions & modal
  const [botModalOpen, setBotModalOpen] = useState(false);
  const [bots, setBots] = useState<BotSessionView[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [data, botsData] = await Promise.all([
        fetchProjects(showArchived),
        fetchBotsApi().catch(() => ({ bots: [] }))
      ]);
      setProjects(data.projects);
      setUnassigned(data.unassigned);
      setBots(botsData.bots);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setProjects([]);
      } else {
        setErrorMsg(e.message || 'Failed to load projects.');
      }
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setFormMode('create');
    setNameInput('');
    setDescInput('');
    setColorInput(0);
    setFormError(null);
  };

  const openRename = (p: ProjectSummary) => {
    setFormMode({ project: p });
    setNameInput(p.name);
    setDescInput(p.description ?? '');
    setColorInput(p.colorIndex);
    setFormError(null);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    setFormBusy(true);
    setFormError(null);
    try {
      if (formMode === 'create') {
        await createProjectApi({
          name: nameInput.trim(),
          description: descInput.trim() || null,
          colorIndex: colorInput
        });
      } else if (formMode && 'project' in formMode) {
        await updateProjectApi(formMode.project.id, {
          name: nameInput.trim(),
          description: descInput.trim() || null,
          colorIndex: colorInput
        });
      }
      setFormMode(null);
      await load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setFormBusy(false);
    }
  };

  const handleToggleArchive = async (p: ProjectSummary) => {
    await updateProjectApi(p.id, { archived: !p.archivedAt });
    await load();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteMode === 'deleteMeetings' && deleteConfirmText.trim() !== deleteTarget.name) return;
    await deleteProjectApi(deleteTarget.id, deleteMode);
    setDeleteTarget(null);
    setDeleteConfirmText('');
    await load();
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreMsg(null);
    try {
      await restoreWorkspaceKeyApi(restoreKey.trim());
      setRestoreOpen(false);
      setRestoreKey('');
      await load();
    } catch (err) {
      setRestoreMsg((err as Error).message);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinMsg(null);
    try {
      await joinProjectByCodeApi(joinCode.trim());
      setJoinOpen(false);
      setJoinCode('');
      await load();
    } catch (err) {
      setJoinMsg((err as Error).message);
    }
  };

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <AppShell
      title="Projects"
      subtitle="Organize meetings, share folders by access code, and dispatch Vinxa AI Notetaker"
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBotModalOpen(true)}
            className="rounded-pill border border-accent/40 bg-mint px-3.5 py-1.5 text-xs font-semibold text-accent-deep hover:bg-accent/15 min-h-[36px]"
          >
            Send Vinxa Bot to Meet
          </button>
          <button
            type="button"
            onClick={() => {
              setJoinOpen((v) => !v);
              setRestoreOpen(false);
            }}
            className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[36px]"
          >
            Join with code
          </button>
          <button
            type="button"
            onClick={() => {
              setRestoreOpen((v) => !v);
              setJoinOpen(false);
            }}
            className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[36px]"
          >
            Restore workspace
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-semibold shadow-soft hover:bg-accent-deep min-h-[36px]"
          >
            + New project
          </button>
        </div>
      }
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-card border border-line bg-surface px-4 py-2.5 shadow-soft">
              <p className="text-[11px] text-muted font-medium">Folders</p>
              <p className="text-lg font-bold text-ink tabular-nums">{projects.length}</p>
            </div>
            <div className="rounded-card border border-line bg-surface px-4 py-2.5 shadow-soft">
              <p className="text-[11px] text-muted font-medium">Unassigned</p>
              <p className="text-lg font-bold text-ink tabular-nums">{unassigned.meetingCount}</p>
            </div>
            <div className="rounded-card border border-line bg-surface px-4 py-2.5 shadow-soft">
              <p className="text-[11px] text-muted font-medium">Active Bots</p>
              <p className="text-lg font-bold text-accent tabular-nums">
                {bots.filter((b) => b.status === 'joining' || b.status === 'waiting_admission' || b.status === 'joined' || b.status === 'reconnecting').length}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter projects…"
              aria-label="Filter projects"
              className="rounded-pill border border-line bg-surface px-4 py-2 text-xs text-ink placeholder:text-muted-2 focus:outline-none focus:ring-2 focus:ring-accent min-w-[220px] shadow-soft"
            />
            <label className="inline-flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="accent-[#4f46e5]"
              />
              <span>Show archived</span>
            </label>
          </div>
        </div>

        {joinOpen && (
          <form
            onSubmit={(e) => void handleJoinByCode(e)}
            className="rounded-card border border-accent/40 bg-surface p-5 space-y-3 max-w-lg"
          >
            <h2 className="text-sm font-bold text-ink">Join Shared Project</h2>
            <p className="text-xs text-muted">
              Enter the <span className="font-mono">WRP-XXXX-XXXX</span> access code shared by the project owner.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="WRP-XXXX-XXXX"
                aria-label="Project access code"
                className="flex-1 min-w-[200px] font-mono uppercase text-xs rounded-input border border-line bg-surface-2 px-3 py-2 text-ink"
              />
              <button
                type="submit"
                disabled={!joinCode.trim()}
                className="rounded-pill bg-accent text-accent-ink px-4 py-2 text-xs font-bold disabled:opacity-40"
              >
                Join project
              </button>
            </div>
            {joinMsg && <p className="text-xs text-danger">{joinMsg}</p>}
          </form>
        )}

        {restoreOpen && (
          <form
            onSubmit={(e) => void handleRestore(e)}
            className="rounded-card border border-line bg-surface p-5 space-y-3 max-w-lg"
          >
            <h2 className="text-sm font-bold text-ink">Restore Workspace</h2>
            <p className="text-xs text-muted">
              Paste your <span className="font-mono">own_…</span> workspace key to open your projects in this browser.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={restoreKey}
                onChange={(e) => setRestoreKey(e.target.value)}
                placeholder="own_..."
                aria-label="Workspace key"
                className="flex-1 min-w-[200px] font-mono text-xs rounded-input border border-line bg-surface-2 px-3 py-2 text-ink"
              />
              <button
                type="submit"
                className="rounded-pill bg-accent text-accent-ink px-4 py-2 text-xs font-bold"
              >
                Restore
              </button>
            </div>
            {restoreMsg && <p className="text-xs text-danger">{restoreMsg}</p>}
          </form>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-card border border-danger/40 bg-danger-bg px-4 py-3 text-xs text-danger flex items-center justify-between">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold">
              Retry
            </button>
          </div>
        )}

        <BotSessionBanner
          bots={bots}
          onBotUpdated={(updated) =>
            setBots((prev) => prev.map((b) => (b.id === updated.id ? updated : b)))
          }
          onSessionCompleted={() => void load()}
          onRetry={() => setBotModalOpen(true)}
        />

        {/* Pinned Unassigned Card */}
        <section className="rounded-card border border-line-soft bg-surface-2/60 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-eyebrow text-accent">
                Unassigned
              </span>
              <span className="font-mono text-xs px-2 py-0.5 rounded-pill bg-surface border border-line text-ink">
                {unassigned.meetingCount} {unassigned.meetingCount === 1 ? 'meeting' : 'meetings'}
              </span>
            </div>
            <p className="text-xs text-muted">
              Meetings that don’t belong to a project yet. Open to shift or delete them.
            </p>
          </div>
          <Link
            href="/projects/unassigned"
            className="rounded-pill border border-line-soft bg-surface px-4 py-2 text-xs font-bold text-ink hover:border-accent min-h-[40px] inline-flex items-center"
          >
            View &amp; shift meetings →
          </Link>
        </section>

        {/* Projects Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-40 rounded-card border border-line bg-surface animate-pulse" />
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-card border border-dashed border-line-soft bg-surface/60 p-10 text-center space-y-3">
            <p className="text-base font-bold text-ink">
              {query.trim()
                ? 'No projects match your filter.'
                : 'Create your first project to group related meetings.'}
            </p>
            {!query.trim() && (
              <button
                type="button"
                onClick={openCreate}
                className="rounded-pill bg-accent text-accent-ink px-5 py-2 text-xs font-bold"
              >
                + New project
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredProjects.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                onRename={openRename}
                onToggleArchive={(proj) => void handleToggleArchive(proj)}
                onDeleteClick={(proj) => {
                  setDeleteTarget(proj);
                  setDeleteMode('unassign');
                  setDeleteConfirmText('');
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Create / Rename Dialog */}
      {formMode && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setFormMode(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSubmitForm(e)}
            className="w-full max-w-md rounded-card border border-line bg-surface p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-ink">
              {formMode === 'create' ? 'New project' : `Rename ${formMode.project.name}`}
            </h2>
            <div className="space-y-1.5">
              <label htmlFor="modal-proj-name" className="block text-xs font-semibold text-muted">
                Name
              </label>
              <input
                id="modal-proj-name"
                type="text"
                maxLength={60}
                autoFocus
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Q4 Product Launch"
                className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-sm text-ink"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="modal-proj-desc" className="block text-xs font-semibold text-muted">
                Description (optional)
              </label>
              <textarea
                id="modal-proj-desc"
                maxLength={300}
                rows={2}
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-sm text-ink"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Color ${idx + 1}`}
                  onClick={() => setColorInput(idx)}
                  className={`w-7 h-7 rounded-full border-2 ${
                    colorInput === idx ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: `var(--spk-${idx + 1}-dot)` }}
                />
              ))}
            </div>
            {formError && <p className="text-xs text-danger">{formError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormMode(null)}
                className="rounded-pill border border-line px-4 py-1.5 text-xs text-muted hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formBusy || !nameInput.trim()}
                className="rounded-pill bg-accent text-accent-ink px-5 py-1.5 text-xs font-bold disabled:opacity-50"
              >
                {formBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Project Dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-card border border-danger/40 bg-surface p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-danger">Delete {deleteTarget.name}?</h2>
            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="del-mode"
                  checked={deleteMode === 'unassign'}
                  onChange={() => setDeleteMode('unassign')}
                />
                <span>Keep meetings (move them to Unassigned)</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer text-danger">
                <input
                  type="radio"
                  name="del-mode"
                  checked={deleteMode === 'deleteMeetings'}
                  onChange={() => setDeleteMode('deleteMeetings')}
                />
                <span>Permanently delete all meetings &amp; transcripts in this project</span>
              </label>
            </div>

            {deleteMode === 'deleteMeetings' && (
              <div className="space-y-1.5">
                <p className="text-xs text-muted">
                  Type <span className="font-mono font-bold text-ink">{deleteTarget.name}</span> to confirm:
                </p>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink"
                />
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-pill border border-line px-4 py-1.5 text-xs text-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deleteMode === 'deleteMeetings' && deleteConfirmText.trim() !== deleteTarget.name
                }
                onClick={() => void handleConfirmDelete()}
                className="rounded-pill bg-danger text-white px-4 py-1.5 text-xs font-bold disabled:opacity-40"
              >
                Delete project
              </button>
            </div>
          </div>
        </div>
      )}
      <SendBotModal
        open={botModalOpen}
        projects={projects}
        onClose={() => setBotModalOpen(false)}
        onStarted={(bot) => {
          setBots((prev) => [bot, ...prev.filter((b) => b.id !== bot.id)]);
          void load();
        }}
      />
    </AppShell>
  );
}
