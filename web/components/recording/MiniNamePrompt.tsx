'use client';

import React, { useEffect, useState } from 'react';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { PendingNamePrompt } from '@/lib/store/useMeetingStore';

interface MiniNamePromptProps {
  prompt: PendingNamePrompt;
  speakers: Record<string, SpeakerRecord>;
  roster: string[];
  onRename: (speakerId: SpeakerId, name: string) => void;
  onMerge: (from: SpeakerId, into: SpeakerId) => void;
  onSkip: (speakerId: SpeakerId) => void;
}

export function MiniNamePrompt({
  prompt,
  speakers,
  roster,
  onRename,
  onMerge,
  onSkip
}: MiniNamePromptProps) {
  const [name, setName] = useState('');

  useEffect(() => {
    setName('');
  }, [prompt.speakerId, prompt.triggeringSegmentId]);

  const usedNames = new Set(
    Object.values(speakers)
      .filter((s) => s.aliasOf === null && s.displayName?.trim())
      .map((s) => s.displayName!.trim().toLowerCase())
  );
  const canonicalTabCount = Object.values(speakers).filter(
    (s) => s.id.startsWith('tab:') && s.aliasOf === null
  ).length;
  const availableRoster = roster.filter((r) => !usedNames.has(r.trim().toLowerCase()));
  const existingNamed = Object.values(speakers)
    .filter(
      (s) => s.aliasOf === null && s.id !== prompt.speakerId && Boolean(s.displayName?.trim())
    )
    .map((s) => ({
      id: s.id,
      name: resolveSpeaker({ speakerId: s.id }, speakers).displayName
    }));
  const isRosterFull =
    roster.length > 0 &&
    (canonicalTabCount > roster.length || availableRoster.length === 0) &&
    existingNamed.length > 0;

  const submitName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onRename(prompt.speakerId, trimmed);
  };

  return (
    <div className="mb-2 p-2 rounded-lg bg-neutral-900 border border-amber-500/40 space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold text-amber-300">
          {isRosterFull ? 'Already named?' : 'New voice — who is this?'}
        </span>
        <button
          type="button"
          onClick={() => onSkip(prompt.speakerId)}
          className="text-neutral-400 hover:text-white"
        >
          Skip
        </button>
      </div>
      {prompt.quote && (
        <p className="text-[11px] text-neutral-400 italic truncate">&ldquo;{prompt.quote}&rdquo;</p>
      )}
      {(isRosterFull ? existingNamed.length > 0 : availableRoster.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {isRosterFull
            ? existingNamed.map((spk) => (
                <button
                  key={spk.id}
                  type="button"
                  onClick={() => onMerge(prompt.speakerId, spk.id)}
                  className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                >
                  {spk.name}
                </button>
              ))
            : availableRoster.map((rosterName) => (
                <button
                  key={rosterName}
                  type="button"
                  onClick={() => onRename(prompt.speakerId, rosterName)}
                  className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-200 border border-cyan-700 text-[11px] font-semibold"
                >
                  {rosterName}
                </button>
              ))}
        </div>
      )}
      <form onSubmit={submitName} className="flex items-center gap-1">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Type a name"
          aria-label="Speaker name"
          autoFocus
          className="flex-1 min-w-0 px-2 py-1 rounded bg-neutral-950 border border-neutral-700 text-white placeholder-neutral-500 text-[11px] focus:outline-none focus:border-cyan-500"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="px-2 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold disabled:opacity-40"
        >
          Save
        </button>
      </form>
    </div>
  );
}
