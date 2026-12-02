'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { PendingNamePrompt, SpeakerSuggestion } from '@/lib/store/useMeetingStore';
import { getPaletteClass } from './TranscriptLine';

interface NamePromptCardProps {
  pendingPrompts: PendingNamePrompt[];
  speakers: Record<string, SpeakerRecord>;
  roster: string[];
  suggestions?: SpeakerSuggestion[];
  onRename: (speakerId: SpeakerId, name: string) => void;
  onMerge: (from: SpeakerId, into: SpeakerId) => void;
  onSkip: (speakerId: SpeakerId) => void;
  onDismissSuggestion?: (key: string) => void;
}

export function NamePromptCard({
  pendingPrompts,
  speakers,
  roster,
  suggestions = [],
  onRename,
  onMerge,
  onSkip,
  onDismissSuggestion
}: NamePromptCardProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [otherInput, setOtherInput] = useState('');
  const [showOtherInput, setShowOtherInput] = useState(false);
  const [isUserTypingElsewhere, setIsUserTypingElsewhere] = useState(false);

  const currentPrompt = pendingPrompts[0] ?? null;
  const currentSpeaker = currentPrompt ? speakers[currentPrompt.speakerId] : undefined;

  // Canonical tab speakers
  const canonicalTabSpeakers = useMemo(
    () =>
      Object.values(speakers).filter(
        (s) => s.id.startsWith('tab:') && s.aliasOf === null
      ),
    [speakers]
  );

  // Used names (case-insensitive) across canonical speakers
  const usedNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of Object.values(speakers)) {
      if (s.aliasOf === null && s.displayName?.trim()) {
        set.add(s.displayName.trim().toLowerCase());
      }
    }
    return set;
  }, [speakers]);

  // Existing named canonical speakers for roster-full merge variant
  const existingNamedSpeakers = useMemo(() => {
    return Object.values(speakers)
      .filter(
        (s) =>
          s.aliasOf === null &&
          s.id !== currentPrompt?.speakerId &&
          Boolean(s.displayName?.trim())
      )
      .map((s) => ({
        id: s.id,
        name: resolveSpeaker({ speakerId: s.id }, speakers).displayName,
        color: s.color
      }));
  }, [speakers, currentPrompt?.speakerId]);

  const availableRosterNames = useMemo(
    () => roster.filter((name) => !usedNames.has(name.trim().toLowerCase())),
    [roster, usedNames]
  );

  // Roster-full variant: canonical tab speakers exceed roster size (when roster > 0)
  // OR a new speaker appears after every roster name has been used
  const isRosterFull =
    roster.length > 0 &&
    (canonicalTabSpeakers.length > roster.length || availableRosterNames.length === 0) &&
    existingNamedSpeakers.length > 0;

  // Track if user is typing in another input/textarea outside this card
  useEffect(() => {
    const checkFocus = () => {
      const el = document.activeElement as HTMLElement | null;
      const inCard = el?.closest('[data-name-prompt-card="true"]');
      const isTextField =
        el?.tagName === 'INPUT' ||
        el?.tagName === 'TEXTAREA' ||
        el?.isContentEditable === true;
      setIsUserTypingElsewhere(Boolean(isTextField && !inCard));
    };
    window.addEventListener('focusin', checkFocus);
    window.addEventListener('focusout', checkFocus);
    return () => {
      window.removeEventListener('focusin', checkFocus);
      window.removeEventListener('focusout', checkFocus);
    };
  }, []);

  // Reset local state & start 20s auto-collapse timer whenever current prompt changes
  useEffect(() => {
    setOtherInput('');
    setShowOtherInput(false);
    setIsCollapsed(false);

    if (!currentPrompt) return;

    const timer = setTimeout(() => {
      setIsCollapsed(true);
    }, 20_000);

    return () => clearTimeout(timer);
  }, [currentPrompt?.speakerId, currentPrompt?.triggeringSegmentId]);

  // Keyboard shortcuts: 1-9 pick chips, Esc skips (only when not typing in an input)
  useEffect(() => {
    if (!currentPrompt || isCollapsed || isUserTypingElsewhere) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA') {
        if (e.key === 'Escape') {
          (active as HTMLElement).blur();
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onSkip(currentPrompt.speakerId);
        return;
      }

      const num = Number.parseInt(e.key, 10);
      if (num >= 1 && num <= 9 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = num - 1;
        if (isRosterFull) {
          const target = existingNamedSpeakers[idx];
          if (target) {
            e.preventDefault();
            onMerge(currentPrompt.speakerId, target.id);
          }
        } else {
          const name = roster[idx];
          if (name && !usedNames.has(name.trim().toLowerCase())) {
            e.preventDefault();
            onRename(currentPrompt.speakerId, name);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentPrompt,
    isCollapsed,
    isUserTypingElsewhere,
    isRosterFull,
    existingNamedSpeakers,
    roster,
    usedNames,
    onMerge,
    onRename,
    onSkip
  ]);

  const activeSuggestion = suggestions[0] ?? null;

  if ((!currentPrompt && !activeSuggestion) || isUserTypingElsewhere) {
    return null;
  }

  // Dismissible inline suggestion banner when no prompt is open (or shown above prompt)
  const suggestionBanner = activeSuggestion ? (
    <div
      role="status"
      className="mx-6 mb-2 rounded-xl bg-amber-950/40 border border-amber-500/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs md:text-sm"
    >
      <div className="text-amber-100 min-w-0">
        {activeSuggestion.kind === 'merge' && activeSuggestion.targetSpeakerId ? (
          <span>
            <span className="font-bold">
              {resolveSpeaker({ speakerId: activeSuggestion.speakerId }, speakers).displayName}
            </span>{' '}
            may be{' '}
            <span className="font-bold">
              {resolveSpeaker({ speakerId: activeSuggestion.targetSpeakerId }, speakers).displayName}
            </span>{' '}
            again — {activeSuggestion.reason}
          </span>
        ) : (
          <span>
            <span className="font-bold">
              {resolveSpeaker({ speakerId: activeSuggestion.speakerId }, speakers).displayName}
            </span>{' '}
            may be <span className="font-bold">{activeSuggestion.name}</span> ({activeSuggestion.reason})
          </span>
        )}
      </div>
      <div className="flex items-center space-x-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            if (activeSuggestion.kind === 'merge' && activeSuggestion.targetSpeakerId) {
              onMerge(activeSuggestion.speakerId, activeSuggestion.targetSpeakerId);
            } else if (activeSuggestion.kind === 'name' && activeSuggestion.name) {
              onRename(activeSuggestion.speakerId, activeSuggestion.name);
            }
            onDismissSuggestion?.(activeSuggestion.key);
          }}
          className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/50 font-semibold"
        >
          {activeSuggestion.kind === 'merge' ? 'Merge' : 'Use name'}
        </button>
        <button
          type="button"
          onClick={() => onDismissSuggestion?.(activeSuggestion.key)}
          className="px-2.5 py-1 rounded-lg text-neutral-400 hover:text-white"
        >
          {activeSuggestion.kind === 'merge' ? 'Not her' : 'Dismiss'}
        </button>
      </div>
    </div>
  ) : null;

  if (!currentPrompt) {
    return suggestionBanner;
  }

  // Collapsed pill ("N unnamed voices")
  if (isCollapsed) {
    return (
      <div className="px-6 pb-3 flex justify-end">
        <button
          type="button"
          onClick={() => setIsCollapsed(false)}
          className="inline-flex items-center space-x-2 px-4 py-2 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-amber-500/40 text-amber-300 text-sm font-semibold shadow-lg transition-colors"
        >
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
          <span>
            {pendingPrompts.length} unnamed {pendingPrompts.length === 1 ? 'voice' : 'voices'}
          </span>
        </button>
      </div>
    );
  }

  const colorClass = getPaletteClass(currentSpeaker?.color ?? '1');
  const fallbackLabel = resolveSpeaker({ speakerId: currentPrompt.speakerId }, speakers).displayName;

  const handleOtherSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (otherInput.trim()) {
      onRename(currentPrompt.speakerId, otherInput.trim());
    }
  };

  return (
    <>
      {suggestionBanner}
      <div
        data-name-prompt-card="true"
      role="region"
      aria-label="Identify speaker"
      className="mx-6 mb-3 rounded-2xl bg-neutral-900/95 border border-neutral-700/90 p-4 md:p-5 shadow-2xl space-y-3"
    >
      {/* Screen reader polite announcement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {isRosterFull
          ? `New voice detected: ${currentPrompt.quote}. Is this someone you already named?`
          : `New voice detected: ${currentPrompt.quote}`}
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center space-x-2.5">
            <span className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${colorClass}`}>
              {fallbackLabel}
            </span>
            <span className="text-sm font-bold text-white">
              {currentPrompt.afterGap
                ? 'A new voice appeared after an audio dropout. Same person as before?'
                : isRosterFull
                  ? 'Is this someone you already named?'
                  : 'New voice detected'}
            </span>
          </div>
          <p className="text-sm md:text-base text-neutral-300 italic truncate">
            &ldquo;{currentPrompt.quote}&rdquo;
          </p>
        </div>

        <button
          type="button"
          onClick={() => onSkip(currentPrompt.speakerId)}
          className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          title="Skip (Esc)"
        >
          Skip <span className="text-neutral-500 ml-1">Esc</span>
        </button>
      </div>

      {/* Chips Row */}
      <div className="flex flex-wrap items-center gap-2">
        {isRosterFull ? (
          <>
            {existingNamedSpeakers.map((spk, idx) => (
              <button
                key={spk.id}
                type="button"
                onClick={() => onMerge(currentPrompt.speakerId, spk.id)}
                className="inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-950/70 hover:bg-cyan-900 text-cyan-200 border border-cyan-700/70 text-sm font-semibold transition-colors"
              >
                {idx < 9 && <span className="text-[11px] font-mono text-cyan-400">{idx + 1}</span>}
                <span>{spk.name}</span>
              </button>
            ))}
            {!showOtherInput && (
              <button
                type="button"
                onClick={() => setShowOtherInput(true)}
                className="px-3.5 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-600 text-sm font-semibold"
              >
                Someone new...
              </button>
            )}
          </>
        ) : (
          <>
            {roster.map((name, idx) => {
              const isUsed = usedNames.has(name.trim().toLowerCase());
              return (
                <button
                  key={name}
                  type="button"
                  disabled={isUsed}
                  onClick={() => onRename(currentPrompt.speakerId, name)}
                  className={`inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl text-sm font-semibold border transition-colors ${
                    isUsed
                      ? 'bg-neutral-950 text-neutral-600 border-neutral-800 cursor-not-allowed line-through'
                      : 'bg-cyan-950/70 hover:bg-cyan-900 text-cyan-200 border-cyan-700/70'
                  }`}
                >
                  {idx < 9 && !isUsed && (
                    <span className="text-[11px] font-mono text-cyan-400">{idx + 1}</span>
                  )}
                  <span>{name}</span>
                </button>
              );
            })}
            {!showOtherInput && (
              <button
                type="button"
                onClick={() => setShowOtherInput(true)}
                className="px-3.5 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-600 text-sm font-semibold"
              >
                Other...
              </button>
            )}
          </>
        )}

        {(showOtherInput || roster.length === 0) && (
          <form onSubmit={handleOtherSubmit} className="inline-flex items-center space-x-2">
            <input
              type="text"
              value={otherInput}
              onChange={(e) => setOtherInput(e.target.value)}
              maxLength={40}
              placeholder="Type name + Enter..."
              className="px-3 py-1.5 rounded-xl bg-neutral-950 border border-neutral-700 text-white placeholder-neutral-500 text-sm focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!otherInput.trim()}
              className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold disabled:opacity-40"
            >
              Save
            </button>
          </form>
        )}
      </div>
    </div>
    </>
  );
}
