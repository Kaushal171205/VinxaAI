'use client';

import React, { useEffect, useState } from 'react';
import { BotSessionView, joinBotApi, ProjectSummary } from '@/lib/projects/api';

const MEET_URL_RE = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:\?.*)?$/i;

export function SendBotModal({
  open,
  projects,
  defaultProjectId = null,
  onClose,
  onStarted
}: {
  open: boolean;
  projects: ProjectSummary[];
  defaultProjectId?: string | null;
  onClose: () => void;
  onStarted: (bot: BotSessionView, deduplicated: boolean) => void;
}) {
  const [meetUrl, setMeetUrl] = useState('');
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setProjectId(defaultProjectId ?? '');
      setErrorMsg(null);
    }
  }, [open, defaultProjectId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUrl = meetUrl.trim();
    if (!MEET_URL_RE.test(trimmedUrl)) {
      setErrorMsg('Enter a valid Google Meet URL (https://meet.google.com/xxx-yyyy-zzz).');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await joinBotApi({
        meetUrl: trimmedUrl,
        title: title.trim() || undefined,
        projectId: projectId || null
      });
      setMeetUrl('');
      setTitle('');
      onStarted(res.bot, res.deduplicated);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not launch Vinxa AI Notetaker.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-bot-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-card border border-line bg-surface p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="send-bot-title" className="text-base font-bold text-ink">
              Send Vinxa Bot to Meet
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Joins as <span className="font-semibold text-accent">Vinxa AI Notetaker</span> with mic &amp; camera off.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bot dialog"
            className="rounded-pill border border-line bg-surface-2 px-3 py-1 text-xs text-muted hover:text-ink"
          >
            Esc
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bot-meet-url" className="block text-xs font-semibold text-muted">
            Google Meet URL
          </label>
          <input
            id="bot-meet-url"
            type="url"
            required
            autoFocus
            value={meetUrl}
            onChange={(e) => setMeetUrl(e.target.value)}
            placeholder="https://meet.google.com/abc-defg-hij"
            className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink font-mono placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bot-meet-title" className="block text-xs font-semibold text-muted">
            Meeting Title (optional)
          </label>
          <input
            id="bot-meet-title"
            type="text"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Sprint Planning"
            className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bot-project-select" className="block text-xs font-semibold text-muted">
            Save to Project
          </label>
          <select
            id="bot-project-select"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink"
          >
            <option value="">Unassigned</option>
            {projects
              .filter((p) => !p.archivedAt && p.role !== 'member')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>

        {errorMsg && (
          <p role="alert" className="text-xs text-danger bg-danger-bg border border-danger/30 rounded-xl px-3 py-2">
            {errorMsg}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-pill border border-line px-4 py-2 text-xs text-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !meetUrl.trim()}
            className="rounded-pill bg-accent text-accent-ink px-5 py-2 text-xs font-bold hover:brightness-105 disabled:opacity-40"
          >
            {submitting ? 'Sending bot…' : 'Send Vinxa Bot'}
          </button>
        </div>
      </form>
    </div>
  );
}
