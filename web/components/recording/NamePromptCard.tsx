'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { PendingNamePrompt, SpeakerSuggestion } from '@/lib/store/useMeetingStore';
import { SpeakerPill } from '@/src/ui';
import { useOwnerWindow } from './OwnerWindowContext';

export interface NamePromptCardProps {
  pendingPrompts: PendingNamePrompt[];
  speakers: Record<string, SpeakerRecord>;
  roster: string[];
  suggestions?: SpeakerSuggestion[];
  variant?: 'full' | 'compact';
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
  variant = 'full',
  onRename,
  onMerge,
  onSkip,
  onDismissSuggestion
}: NamePromptCardProps) {
  const { ownerDocument, ownerWindow } = useOwnerWindow();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [otherInput, setOtherInput] = useState('');
  const [showOtherInput, setShowOtherInput] = useState(false);
  const [isUserTypingElsewhere, setIsUserTypingElsewhere] = useState(false);

  const currentPrompt = pendingPrompts[0] ?? null;
  const currentSpeaker = currentPrompt ? speakers[currentPrompt.speakerId] : undefined;

  const canonicalTabSpeakers = useMemo(
    () =>
      Object.values(speakers).filter(
        (s) => s.id.startsWith('tab:') && s.aliasOf === null
      ),
    [speakers]
  );

  const usedNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of Object.values(speakers)) {
      if (s.aliasOf === null && s.displayName?.trim()) {
        set.add(s.displayName.trim().toLowerCase());
      }
    }
    return set;
  }, [speakers]);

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

  const isRosterFull =
    roster.length > 0 &&
    (canonicalTabSpeakers.length > roster.length || availableRosterNames.length === 0) &&
    existingNamedSpeakers.length > 0;

  useEffect(() => {
    if (!ownerDocument || !ownerWindow) return;
    const checkFocus = () => {
      const el = ownerDocument.activeElement as HTMLElement | null;
      const inCard = el?.closest('[data-name-prompt-card="true"]');
      const isTextField =
        el?.tagName === 'INPUT' ||
        el?.tagName === 'TEXTAREA' ||
        el?.isContentEditable === true;
      setIsUserTypingElsewhere(Boolean(isTextField && !inCard));
    };
    ownerWindow.addEventListener('focusin', checkFocus);
    ownerWindow.addEventListener('focusout', checkFocus);
    return () => {
      ownerWindow.removeEventListener('focusin', checkFocus);
      ownerWindow.removeEventListener('focusout', checkFocus);
    };
  }, [ownerDocument, ownerWindow]);

  // Reset local state & start 20s auto-collapse timer when a different speakerId is prompted
  useEffect(() => {
    setOtherInput('');
    setShowOtherInput(false);
    setIsCollapsed(false);

    if (!currentPrompt) return;

    const timer = setTimeout(() => {
      setIsCollapsed(true);
    }, 20_000);

    return () => clearTimeout(timer);
  }, [currentPrompt?.speakerId]);

  useEffect(() => {
    if (!currentPrompt || isCollapsed || isUserTypingElsewhere || !ownerDocument || !ownerWindow) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const active = ownerDocument.activeElement as HTMLElement | null;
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

    ownerWindow.addEventListener('keydown', onKeyDown);
    return () => ownerWindow.removeEventListener('keydown', onKeyDown);
  }, [
    currentPrompt,
    isCollapsed,
    isUserTypingElsewhere,
    isRosterFull,
    existingNamedSpeakers,
    roster,
    usedNames,
    onRename,
    onMerge,
    onSkip,
    ownerDocument,
    ownerWindow
  ]);

  const activeSuggestion = suggestions[0] ?? null;

  if (!currentPrompt && !activeSuggestion) {
    return null;
  }

  if (currentPrompt && isCollapsed) {
    const count = pendingPrompts.length;
    return (
      <div className="px-5 py-2 flex justify-end">
        <button
          type="button"
          onClick={() => setIsCollapsed(false)}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-pill bg-mint text-accent-deep border border-paper-line text-xs font-semibold hover:brightness-95"
        >
          <span className="w-2 h-2 rounded-full bg-warn" aria-hidden="true" />
          <span>{count} unnamed {count === 1 ? 'voice' : 'voices'}</span>
        </button>
      </div>
    );
  }

  const handleOtherSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPrompt) return;
    const trimmed = otherInput.trim();
    if (!trimmed) return;
    onRename(currentPrompt.speakerId, trimmed);
    setOtherInput('');
    setShowOtherInput(false);
  };

  const titleText = currentPrompt?.afterGap
    ? 'Voice after dropout — same person?'
    : isRosterFull
      ? 'Is this someone you already named?'
      : 'New voice detected';

  return (
    <div data-name-prompt-card="true" className={variant === 'compact' ? 'space-y-2' : 'px-5 pb-3 space-y-2'}>
      {activeSuggestion && (
        <div
          role="region"
          aria-label="Speaker suggestion"
          className="rounded-input bg-mint/70 border border-paper-line px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-paper-ink"
        >
          <div className="min-w-0">
            <span className="font-bold text-accent-deep">
              {activeSuggestion.kind === 'merge' ? 'Possible split voice: ' : 'Suggested name: '}
            </span>
            <span className="text-paper-muted">{activeSuggestion.reason}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeSuggestion.kind === 'merge' && activeSuggestion.targetSpeakerId && (
              <button
                type="button"
                onClick={() => {
                  onMerge(activeSuggestion.speakerId, activeSuggestion.targetSpeakerId!);
                  onDismissSuggestion?.(activeSuggestion.key);
                }}
                className="px-3 py-1 rounded-pill bg-accent text-accent-ink font-bold"
              >
                Merge
              </button>
            )}
            {activeSuggestion.kind === 'name' && activeSuggestion.name && (
              <button
                type="button"
                onClick={() => {
                  onRename(activeSuggestion.speakerId, activeSuggestion.name!);
                  onDismissSuggestion?.(activeSuggestion.key);
                }}
                className="px-3 py-1 rounded-pill bg-accent text-accent-ink font-bold"
              >
                Use {activeSuggestion.name}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss suggestion"
              onClick={() => onDismissSuggestion?.(activeSuggestion.key)}
              className="px-2 py-1 text-paper-muted hover:text-paper-ink"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {currentPrompt && (
        <div
          role="region"
          aria-label="Name speaker prompt"
          className="rounded-card bg-mint/50 border border-paper-line px-4 py-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div
                aria-hidden="true"
                className="w-8 h-8 rounded-full bg-mint border border-accent/40 flex items-center justify-center text-accent-deep shrink-0 text-sm"
              >
                ✦
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-paper-ink">{titleText}</span>
                  {pendingPrompts.length > 1 && (
                    <span className="text-[11px] font-semibold text-paper-muted">
                      (1 of {pendingPrompts.length})
                    </span>
                  )}
                </div>
                <p className="text-xs text-paper-muted italic truncate max-w-xl">
                  &ldquo;{currentPrompt.quote}&rdquo;
                </p>
              </div>
            </div>

            {currentSpeaker && (
              <span className="text-[11px] font-mono text-paper-muted shrink-0">
                {currentSpeaker.id}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-11">
            {isRosterFull
              ? existingNamedSpeakers.slice(0, 9).map((spk, idx) => (
                  <SpeakerPill
                    key={spk.id}
                    name={variant === 'full' ? `${idx + 1}. ${spk.name}` : spk.name}
                    speakerId={spk.id}
                    colorIndex={spk.color}
                    onClick={() => onMerge(currentPrompt.speakerId, spk.id)}
                  />
                ))
              : roster.slice(0, 9).map((name, idx) => {
                  const isUsed = usedNames.has(name.trim().toLowerCase());
                  if (isUsed) {
                    return (
                      <span
                        key={name}
                        className="inline-flex items-center rounded-pill px-2.5 py-1 text-xs font-medium bg-paper text-paper-muted/50 border border-paper-line line-through cursor-not-allowed"
                      >
                        {name}
                      </span>
                    );
                  }
                  return (
                    <SpeakerPill
                      key={name}
                      name={name}
                      colorIndex={String((idx + 1) % 8)}
                      onClick={() => onRename(currentPrompt.speakerId, name)}
                    />
                  );
                })}

            {!showOtherInput ? (
              <button
                type="button"
                onClick={() => setShowOtherInput(true)}
                className="rounded-pill border border-dashed border-paper-muted/50 bg-paper px-3 py-1 text-xs font-semibold text-paper-ink hover:border-accent-deep"
              >
                {isRosterFull ? 'Someone new...' : 'Other...'}
              </button>
            ) : (
              <form onSubmit={handleOtherSubmit} className="inline-flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="Custom speaker name"
                  value={otherInput}
                  onChange={(e) => setOtherInput(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setShowOtherInput(false);
                      setOtherInput('');
                    }
                  }}
                  placeholder="Enter name..."
                  autoFocus
                  maxLength={40}
                  className="select-text rounded-pill border border-paper-line bg-paper px-3 py-1 text-xs text-paper-ink focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <button
                  type="submit"
                  className="rounded-pill bg-accent text-accent-ink px-3 py-1 text-xs font-bold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowOtherInput(false);
                    setOtherInput('');
                  }}
                  className="rounded-pill border border-paper-line bg-paper px-2.5 py-1 text-xs font-semibold text-paper-muted hover:text-paper-ink"
                >
                  Cancel
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => onSkip(currentPrompt.speakerId)}
              className="rounded-pill border border-paper-line bg-paper px-3 py-1 text-xs font-semibold text-paper-ink hover:bg-mint/40"
            >
              Skip
            </button>
            <button
              type="button"
              aria-label="Close naming prompt"
              onClick={() => setIsCollapsed(true)}
              className="w-7 h-7 rounded-full border border-paper-line bg-paper text-paper-muted hover:text-paper-ink flex items-center justify-center text-xs"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
