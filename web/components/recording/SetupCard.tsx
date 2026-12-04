'use client';

import React, { useState } from 'react';
import { Button, Checkbox, Eyebrow, Input, Paper, Select } from '@/src/ui';

export interface SetupCardProps {
  title: string;
  userName: string;
  language: string;
  roster: string[];
  onChangeTitle: (val: string) => void;
  onChangeUserName: (val: string) => void;
  onChangeLanguage: (val: string) => void;
  onChangeRoster: (next: string[]) => void;
  onStartRecording: () => void;
  onOpenPreflight?: () => void;
  errorMessage?: string | null;
  projects?: Array<{ id: string; name: string }>;
  selectedProjectId?: string;
  onChangeProjectId?: (val: string) => void;
  onQuickCreateProject?: (name: string) => Promise<void>;
}

export function SetupCard({
  title,
  userName,
  language,
  roster,
  onChangeTitle,
  onChangeUserName,
  onChangeLanguage,
  onChangeRoster,
  onStartRecording,
  onOpenPreflight,
  errorMessage,
  projects = [],
  selectedProjectId = '',
  onChangeProjectId,
  onQuickCreateProject
}: SetupCardProps) {
  const [showAddInput, setShowAddInput] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [hasConsent, setHasConsent] = useState(true);
  const [creatingProj, setCreatingProj] = useState(false);
  const [newProjName, setNewProjName] = useState('');

  const handleAddName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    if (!roster.some((r) => r.toLowerCase() === trimmed.toLowerCase())) {
      onChangeRoster([...roster, trimmed]);
    }
    setDraftName('');
    setShowAddInput(false);
  };

  const removeRosterName = (name: string) => {
    onChangeRoster(roster.filter((r) => r !== name));
  };

  return (
    <Paper className="p-6 sm:p-7 space-y-5">
      <Eyebrow className="!text-accent-deep">Start a Recording</Eyebrow>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-input border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-xs font-medium text-danger"
        >
          {errorMessage}
        </div>
      )}

      <div className="space-y-4">
        <Input
          label="Meeting title"
          value={title}
          onChange={(e) => onChangeTitle(e.target.value)}
          placeholder="Pricing sync"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Your name"
            value={userName}
            onChange={(e) => onChangeUserName(e.target.value)}
            placeholder="Ravi"
          />

          <Select
            label="Language"
            value={language}
            onChange={(e) => onChangeLanguage(e.target.value)}
          >
            <option value="multi">Auto-detect</option>
            <option value="en">English</option>
            <option value="hinglish">Hindi-Hinglish</option>
          </Select>
        </div>

        {onChangeProjectId && (
          <div className="space-y-2">
            <Select
              label="Project (optional)"
              value={selectedProjectId}
              onChange={(e) => {
                if (e.target.value === '__new__') {
                  setCreatingProj(true);
                } else {
                  onChangeProjectId(e.target.value);
                }
              }}
            >
              <option value="">Unassigned (no project)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {onQuickCreateProject && <option value="__new__">+ New project…</option>}
            </Select>
            {creatingProj && onQuickCreateProject && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="New project name"
                  maxLength={60}
                  aria-label="New project name"
                  className="flex-1 rounded-input border border-paper-line bg-white px-3 py-1.5 text-xs text-paper-ink"
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={async () => {
                    if (!newProjName.trim()) return;
                    await onQuickCreateProject(newProjName.trim());
                    setNewProjName('');
                    setCreatingProj(false);
                  }}
                >
                  Create
                </Button>
                <button
                  type="button"
                  onClick={() => setCreatingProj(false)}
                  className="text-xs text-paper-muted hover:text-paper-ink"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {/* Roster chips */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-paper-ink">
            Who&apos;s in this meeting?{' '}
            <span className="font-normal text-paper-muted">(optional, one-tap naming later)</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {roster.map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1.5 rounded-pill bg-mint text-accent-deep px-3 py-1 text-xs font-semibold"
              >
                <span>{name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  onClick={() => removeRosterName(name)}
                  className="hover:text-paper-ink font-bold"
                >
                  ×
                </button>
              </span>
            ))}

            {!showAddInput ? (
              <button
                type="button"
                onClick={() => setShowAddInput(true)}
                className="rounded-pill border border-dashed border-paper-muted/50 px-3 py-1 text-xs font-semibold text-paper-ink hover:border-accent-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                + Add name
              </button>
            ) : (
              <form onSubmit={handleAddName} className="inline-flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="Participant name"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="Priya"
                  autoFocus
                  maxLength={40}
                  className="rounded-pill border border-paper-line px-3 py-1 text-xs text-paper-ink focus:outline-none focus:ring-2 focus:ring-accent w-28"
                />
                <Button type="submit" variant="primary" size="sm">
                  Add
                </Button>
              </form>
            )}
          </div>
        </div>

        <Checkbox
          label="I'll tell everyone in the meeting that I'm recording."
          checked={hasConsent}
          onChange={(e) => setHasConsent(e.target.checked)}
        />

        <Button
          variant="dark"
          size="lg"
          disabled={!hasConsent}
          onClick={onStartRecording}
          className="w-full"
        >
          Start recording
        </Button>

        <p className="text-center text-xs text-paper-muted">
          Next: allow your mic, then pick your meeting tab and tick &ldquo;Share tab audio&rdquo;.
        </p>

        {onOpenPreflight && (
          <button
            type="button"
            onClick={onOpenPreflight}
            className="w-full text-center text-xs font-semibold text-accent-deep hover:underline"
          >
            Test my setup (mic &amp; tab audio)
          </button>
        )}
      </div>
    </Paper>
  );
}
