'use client';

import React, { useState } from 'react';
import {
  fetchWorkspaceKeyApi,
  ProjectSummary,
  restoreWorkspaceKeyApi
} from '@/lib/projects/api';

export function ProjectSettingsTab({
  project,
  onUpdate,
  onDelete
}: {
  project: ProjectSummary;
  onUpdate: (patch: {
    name?: string;
    description?: string | null;
    colorIndex?: number;
    archived?: boolean;
  }) => Promise<void>;
  onDelete: (mode: 'unassign' | 'deleteMeetings') => Promise<void>;
}) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [colorIndex, setColorIndex] = useState(project.colorIndex);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const [deleteMode, setDeleteMode] = useState<'unassign' | 'deleteMeetings' | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  // Workspace key reveal / restore
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await onUpdate({
        name: name.trim(),
        description: description.trim() || null,
        colorIndex
      });
      setSaveMsg('Project settings saved.');
    } catch (err) {
      setSaveMsg((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRevealKey = async () => {
    if (revealedKey) {
      setRevealedKey(null);
      return;
    }
    const { key } = await fetchWorkspaceKeyApi();
    setRevealedKey(key);
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreMsg(null);
    try {
      await restoreWorkspaceKeyApi(restoreInput.trim());
      setRestoreMsg('Workspace restored. Reloading…');
      window.location.href = '/projects';
    } catch (err) {
      setRestoreMsg((err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      {/* General Settings */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="rounded-card border border-line bg-surface p-6 space-y-4"
      >
        <h2 className="text-base font-bold text-ink">Project Details</h2>

        <div className="space-y-1.5">
          <label htmlFor="proj-name-input" className="block text-xs font-semibold text-muted">
            Name
          </label>
          <input
            id="proj-name-input"
            type="text"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="proj-desc-input" className="block text-xs font-semibold text-muted">
            Description
          </label>
          <textarea
            id="proj-desc-input"
            maxLength={300}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-semibold text-muted">Color</span>
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Select color ${idx + 1}`}
                aria-pressed={colorIndex === idx}
                onClick={() => setColorIndex(idx)}
                className={`w-8 h-8 rounded-full border-2 flex items-center justify-center ${
                  colorIndex === idx ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: `var(--spk-${idx + 1}-dot)` }}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="rounded-pill bg-accent text-accent-ink px-5 py-2 text-xs font-bold hover:brightness-105 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>

          <button
            type="button"
            onClick={() => void onUpdate({ archived: !project.archivedAt })}
            className="rounded-pill border border-line bg-surface-2 px-4 py-2 text-xs font-semibold text-ink hover:border-accent"
          >
            {project.archivedAt ? 'Unarchive project' : 'Archive project'}
          </button>
        </div>

        {saveMsg && <p className="text-xs text-accent">{saveMsg}</p>}
      </form>

      {/* Workspace Key */}
      <section className="rounded-card border border-line bg-surface p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-ink">Workspace Key</h2>
          <p className="text-xs text-warn">
            Anyone with this key can open all your projects and meetings. Keep it private.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            readOnly
            aria-label="Workspace key"
            value={revealedKey ?? '••••••••••••••••••••••••••••••••••••'}
            className="flex-1 min-w-[200px] font-mono text-xs rounded-input border border-line bg-surface-2 px-3 py-2 text-ink"
          />
          <button
            type="button"
            onClick={() => void handleRevealKey()}
            className="rounded-pill border border-line bg-surface-2 px-3.5 py-2 text-xs font-semibold text-ink hover:border-accent"
          >
            {revealedKey ? 'Hide' : 'Reveal'}
          </button>
          {revealedKey && (
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(revealedKey);
                setKeyCopied(true);
                setTimeout(() => setKeyCopied(false), 2000);
              }}
              className="rounded-pill bg-accent text-accent-ink px-3.5 py-2 text-xs font-bold"
            >
              {keyCopied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>

        <form onSubmit={(e) => void handleRestore(e)} className="pt-2 border-t border-line/60 space-y-2">
          <label htmlFor="restore-key-input" className="block text-xs font-semibold text-muted">
            Restore another workspace
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="restore-key-input"
              type="password"
              value={restoreInput}
              onChange={(e) => setRestoreInput(e.target.value)}
              placeholder="Paste own_... workspace key"
              className="flex-1 min-w-[200px] font-mono text-xs rounded-input border border-line bg-surface-2 px-3 py-2 text-ink placeholder:text-muted"
            />
            <button
              type="submit"
              disabled={!restoreInput.trim()}
              className="rounded-pill border border-line bg-surface-2 px-4 py-2 text-xs font-semibold text-ink hover:border-accent disabled:opacity-50"
            >
              Restore
            </button>
          </div>
          {restoreMsg && <p className="text-xs text-muted">{restoreMsg}</p>}
        </form>
      </section>

      {/* Danger Zone */}
      <section className="rounded-card border border-danger/40 bg-danger-bg/40 p-6 space-y-4">
        <h2 className="text-base font-bold text-danger">Delete Project</h2>
        <p className="text-xs text-muted">
          Choose whether to move meetings back to Unassigned or permanently delete all meetings and transcripts inside this project.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setDeleteMode('unassign');
              setConfirmText('');
            }}
            className="rounded-pill border border-line bg-surface px-4 py-2 text-xs font-semibold text-ink hover:border-accent"
          >
            Delete project (keep meetings in Unassigned)
          </button>
          <button
            type="button"
            onClick={() => {
              setDeleteMode('deleteMeetings');
              setConfirmText('');
            }}
            className="rounded-pill border border-danger/50 bg-danger-bg px-4 py-2 text-xs font-semibold text-danger"
          >
            Delete project &amp; all meetings
          </button>
        </div>

        {deleteMode && (
          <div className="rounded-2xl border border-danger/40 bg-surface p-4 space-y-3">
            <p className="text-xs text-ink">
              Type <span className="font-mono font-bold text-danger">{project.name}</span> to confirm{' '}
              {deleteMode === 'deleteMeetings'
                ? 'permanent deletion of this project and all its meetings.'
                : 'deleting this project folder (meetings will move to Unassigned).'}
            </p>
            <input
              type="text"
              aria-label="Confirm project name"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={project.name}
              className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting || confirmText.trim() !== project.name}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await onDelete(deleteMode);
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="rounded-pill bg-danger text-white px-4 py-1.5 text-xs font-bold disabled:opacity-40"
              >
                {deleting ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                onClick={() => setDeleteMode(null)}
                className="rounded-pill border border-line px-3 py-1.5 text-xs text-muted hover:text-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
