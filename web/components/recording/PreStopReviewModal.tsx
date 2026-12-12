'use client';

import React, { useState } from 'react';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { ResolvedTranscriptLine } from '@/lib/store/useMeetingStore';
import { getPaletteClass } from './TranscriptLine';

interface PreStopReviewModalProps {
  isOpen: boolean;
  speakers: Record<string, SpeakerRecord>;
  lines: ResolvedTranscriptLine[];
  roster: string[];
  onRename: (speakerId: SpeakerId, name: string) => void;
  onMerge: (from: SpeakerId, into: SpeakerId) => void;
  onContinueWithoutNaming: () => void;
}

export function PreStopReviewModal({
  isOpen,
  speakers,
  lines,
  roster,
  onRename,
  onMerge,
  onContinueWithoutNaming
}: PreStopReviewModalProps) {
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});

  if (!isOpen) return null;

  const unnamedSpeakers = Object.values(speakers).filter(
    (s) => s.id.startsWith('tab:') && s.aliasOf === null && !s.displayName?.trim()
  );

  const canonicalTargets = Object.values(speakers)
    .filter((s) => s.aliasOf === null)
    .map((s) => ({
      id: s.id,
      name: resolveSpeaker({ speakerId: s.id }, speakers).displayName
    }));

  const usedNames = new Set(
    Object.values(speakers)
      .filter((s) => s.aliasOf === null && s.displayName?.trim())
      .map((s) => s.displayName!.trim().toLowerCase())
  );

  if (unnamedSpeakers.length === 0) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Name remaining speakers"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-2xl bg-neutral-900 border border-neutral-700 rounded-2xl p-6 md:p-8 shadow-2xl space-y-5 text-neutral-100">
        <div className="space-y-1 border-b border-neutral-800 pb-4">
          <h2 className="text-xl md:text-2xl font-bold text-white">
            Name Remaining Voices
          </h2>
          <p className="text-xs md:text-sm text-neutral-400">
            Your meeting notes are already generating in the background. Label any unnamed speakers below or continue.
          </p>
        </div>

        <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
          {unnamedSpeakers.map((spk) => {
            const sampleLine = lines.find(
              (l) => l.canonicalSpeakerId === spk.id && l.isFinal
            );
            const fallback = resolveSpeaker({ speakerId: spk.id }, speakers).displayName;
            const draft = nameDrafts[spk.id] ?? '';

            return (
              <div
                key={spk.id}
                className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${getPaletteClass(spk.color)}`}
                  >
                    {fallback}
                  </span>
                  <select
                    aria-label={`Merge ${fallback} into`}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        onMerge(spk.id, e.target.value as SpeakerId);
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-neutral-900 border border-neutral-700 text-xs text-neutral-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="">Merge into...</option>
                    {canonicalTargets
                      .filter((t) => t.id !== spk.id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.id})
                        </option>
                      ))}
                  </select>
                </div>

                {sampleLine && (
                  <p className="text-sm text-neutral-300 italic">
                    &ldquo;{sampleLine.text}&rdquo;
                  </p>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = draft.trim();
                    if (trimmed) {
                      onRename(spk.id, trimmed);
                      setNameDrafts((prev) => ({ ...prev, [spk.id]: '' }));
                    }
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) =>
                      setNameDrafts((prev) => ({ ...prev, [spk.id]: e.target.value }))
                    }
                    maxLength={40}
                    placeholder={`Enter name for ${fallback}...`}
                    aria-label={`Name for ${fallback}`}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-700 text-white placeholder-neutral-500 text-xs md:text-sm focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    Save
                  </button>
                </form>

                {roster.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {roster.map((name) => {
                      const isUsed = usedNames.has(name.trim().toLowerCase());
                      return (
                        <button
                          key={name}
                          type="button"
                          disabled={isUsed}
                          onClick={() => onRename(spk.id, name)}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
                            isUsed
                              ? 'bg-neutral-900 text-neutral-600 border-neutral-800 cursor-not-allowed'
                              : 'bg-cyan-950/70 hover:bg-cyan-900 text-cyan-200 border-cyan-700/70'
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-2 border-t border-neutral-800">
          <button
            type="button"
            onClick={onContinueWithoutNaming}
            className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-bold"
          >
            Continue without naming
          </button>
        </div>
      </div>
    </div>
  );
}
