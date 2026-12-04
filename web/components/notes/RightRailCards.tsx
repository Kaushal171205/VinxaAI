'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AskCitation, SpeakerId } from '@wrapup/shared';
import { SpeakerPill } from '@/src/ui';
import { AskPanel } from './AskPanel';
import { PublicSpeaker, SpeakerTalkStat } from './types';

export function ProjectAssignCard({
  projects,
  currentProjectId,
  onMoveToProject,
  onCreateProject
}: {
  projects: Array<{ id: string; name: string }>;
  currentProjectId: string | null;
  onMoveToProject: (projectId: string | null) => Promise<void>;
  onCreateProject?: (name: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const handleSelectChange = async (value: string) => {
    if (value === '__new__') {
      setCreating(true);
      return;
    }
    setBusy(true);
    try {
      await onMoveToProject(value === '' ? null : value);
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !onCreateProject) return;
    setBusy(true);
    try {
      await onCreateProject(trimmed);
      setNewName('');
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="save-to-project" className="rounded-card border border-line bg-surface p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="done-project-select" className="text-xs font-bold uppercase tracking-eyebrow text-accent">
          Save to Project
        </label>
        {currentProjectId && (
          <Link
            href={`/projects/${currentProjectId}`}
            className="text-[11px] font-semibold text-accent hover:underline"
          >
            Open project →
          </Link>
        )}
      </div>

      <select
        id="done-project-select"
        disabled={busy}
        value={currentProjectId ?? ''}
        onChange={(e) => void handleSelectChange(e.target.value)}
        className="w-full rounded-input border border-line bg-surface-2 px-3 py-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent"
      >
        <option value="">Unassigned (no project)</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        {onCreateProject && <option value="__new__">+ New project…</option>}
      </select>

      {creating && (
        <form onSubmit={(e) => void handleCreate(e)} className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Project name"
            maxLength={60}
            aria-label="New project name"
            className="flex-1 min-w-0 rounded-input border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button
            type="submit"
            disabled={busy || !newName.trim()}
            className="rounded-pill bg-accent text-accent-ink px-3 py-1.5 text-xs font-bold disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewName('');
            }}
            className="rounded-pill border border-line px-2.5 py-1.5 text-xs text-muted hover:text-ink"
          >
            Cancel
          </button>
        </form>
      )}
    </section>
  );
}

export function ShareCard({
  shareUrl,
  shareExpiresAt,
  allowPublicAsk,
  onCopyLink,
  onSetExpiry,
  onRevoke,
  onTogglePublicAsk
}: {
  shareUrl: string | null;
  shareExpiresAt: string | null;
  allowPublicAsk: boolean;
  onCopyLink: () => void;
  onSetExpiry: (days: number | null) => Promise<void>;
  onRevoke: () => Promise<void>;
  onTogglePublicAsk: (next: boolean) => Promise<void>;
}) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const expiryText = shareExpiresAt
    ? `Expires ${new Date(shareExpiresAt).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' })}`
    : 'Never expires';

  return (
    <section id="share-card" className="rounded-card border border-line bg-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-eyebrow text-accent">Share Notes</h2>
        <span className="text-[11px] font-medium text-muted">
          {shareUrl ? `Link active · ${expiryText}` : 'Link revoked'}
        </span>
      </div>

      {shareUrl ? (
        <div className="flex items-center gap-2 rounded-input border border-line bg-surface-2 px-3 py-2">
          <span className="font-mono text-xs text-ink truncate flex-1">{shareUrl}</span>
          <button
            type="button"
            onClick={onCopyLink}
            className="rounded-pill bg-accent text-accent-ink px-3 py-1 text-xs font-bold shrink-0"
          >
            Copy
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void onSetExpiry(null)}
          className="w-full rounded-pill bg-accent text-accent-ink py-2 text-xs font-bold"
        >
          Create share link
        </button>
      )}

      {shareUrl && (
        <>
          <div className="flex items-center justify-between gap-2 text-xs">
            <label htmlFor="share-expiry-select" className="text-muted font-medium">
              Link expiry
            </label>
            <select
              id="share-expiry-select"
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === '1') void onSetExpiry(1);
                else if (v === '7') void onSetExpiry(7);
                else if (v === 'never') void onSetExpiry(null);
              }}
              className="rounded-input border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="" disabled>{expiryText}</option>
              <option value="1">1 day</option>
              <option value="7">7 days</option>
              <option value="never">Never</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div>
              <span id="viewer-ask-label" className="block text-xs font-semibold text-ink">
                Allow viewers to ask
              </span>
              <span className="block text-[11px] text-muted">
                Lets link visitors ask AI about this meeting.
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allowPublicAsk}
              aria-labelledby="viewer-ask-label"
              onClick={() => void onTogglePublicAsk(!allowPublicAsk)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                allowPublicAsk ? 'bg-accent' : 'bg-surface-2 border-line-soft'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition ${
                  allowPublicAsk ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-line text-xs">
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-accent hover:underline"
            >
              Open public page ↗
            </a>
            {!confirmRevoke ? (
              <button
                type="button"
                onClick={() => setConfirmRevoke(true)}
                className="text-danger hover:underline font-semibold"
              >
                Revoke
              </button>
            ) : null}
          </div>

          {confirmRevoke && (
            <div className="rounded-input border border-danger/40 bg-danger-bg p-3 space-y-2 text-xs">
              <p className="text-ink">Anyone with the link will lose access.</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(false)}
                  className="rounded-pill border border-line bg-surface px-3 py-1 font-semibold text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onRevoke();
                    setConfirmRevoke(false);
                  }}
                  className="rounded-pill bg-danger text-white px-3 py-1 font-bold"
                >
                  Confirm Revoke
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function AskCard({
  isOwner,
  meetingId,
  publicToken,
  ownerToken,
  onSelectCitation
}: {
  isOwner: boolean;
  meetingId?: string;
  publicToken?: string;
  ownerToken?: string | null;
  onSelectCitation: (citation: AskCitation) => void;
}) {
  return (
    <div className="space-y-2">
      <AskPanel
        scope="meeting"
        meetingId={meetingId}
        publicToken={publicToken}
        ownerToken={ownerToken}
        suggestedQuestions={['What was decided?', 'Who owns what?', 'Any open questions?']}
        onSelectCitation={onSelectCitation}
      />
      {isOwner && (
        <div className="flex justify-end px-1">
          <Link href="/ask" className="text-xs font-semibold text-accent hover:underline">
            Ask all meetings →
          </Link>
        </div>
      )}
    </div>
  );
}

export function SpeakersCard({
  speakers,
  talkStats,
  onRenameSpeaker,
  onMergeSpeaker
}: {
  speakers: PublicSpeaker[];
  talkStats: SpeakerTalkStat[];
  onRenameSpeaker?: (speakerId: SpeakerId, name: string) => Promise<void>;
  onMergeSpeaker?: (from: SpeakerId, into: SpeakerId) => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const canonical = speakers.filter((s) => !s.aliasOf);
  const statMap = new Map(talkStats.map((t) => [t.id, t.percent]));

  return (
    <section className="rounded-card border border-line bg-surface p-5 space-y-3">
      <h2 className="text-xs font-bold uppercase tracking-eyebrow text-accent">Speakers</h2>
      <div className="space-y-2.5">
        {canonical.map((spk) => {
          const isUnnamed = spk.id.startsWith('tab:') && !spk.displayName?.trim();
          const name = spk.displayName?.trim() || (spk.id === 'mic:0' ? 'You' : `Speaker ${spk.id.split(':')[1] ?? '1'}`);
          const pct = statMap.get(spk.id);

          return (
            <div key={spk.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <SpeakerPill name={name} speakerId={spk.id} colorIndex={spk.color} />
                  {pct !== undefined && <span className="font-mono text-muted">{pct}%</span>}
                  {isUnnamed && (
                    <span className="text-[11px] px-2 py-0.5 rounded-pill border border-dashed border-warn/50 text-warn">
                      unnamed
                    </span>
                  )}
                </div>
                {onRenameSpeaker && editingId !== spk.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(spk.id);
                      setDraft(spk.displayName ?? '');
                    }}
                    className="text-accent hover:underline font-semibold shrink-0"
                  >
                    Rename
                  </button>
                )}
              </div>

              {editingId === spk.id && onRenameSpeaker && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (draft.trim()) {
                      await onRenameSpeaker(spk.id as SpeakerId, draft.trim());
                    }
                    setEditingId(null);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    aria-label={`Rename ${name}`}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Enter name…"
                    autoFocus
                    className="flex-1 min-w-0 rounded-input border border-line bg-surface-2 px-2.5 py-1 text-xs text-ink placeholder:text-muted"
                  />
                  <button type="submit" className="rounded-pill bg-accent text-accent-ink px-2.5 py-1 text-xs font-bold">
                    Save
                  </button>
                  {onMergeSpeaker && canonical.length > 1 && (
                    <select
                      aria-label={`Merge ${name} into`}
                      defaultValue=""
                      onChange={async (e) => {
                        if (e.target.value) {
                          await onMergeSpeaker(spk.id as SpeakerId, e.target.value as SpeakerId);
                          setEditingId(null);
                        }
                      }}
                      className="rounded-input border border-line bg-surface-2 px-2 py-1 text-xs text-ink"
                    >
                      <option value="">Merge…</option>
                      {canonical
                        .filter((t) => t.id !== spk.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.displayName || t.id}
                          </option>
                        ))}
                    </select>
                  )}
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
