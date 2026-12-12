import { useMemo } from 'react';
import { create } from 'zustand';
import {
  TranscriptEvent,
  Moment,
  GapSegment,
  AudioChannel,
  SpeakerId,
  SpeakerRecord,
  SpeakerEdit,
  resolveSpeaker,
  applyEdit,
  undoEdit
} from '@wrapup/shared';
import { ConnectionState } from '../stream/StreamClient';

export interface PendingNamePrompt {
  speakerId: SpeakerId;
  quote: string;
  triggeringSegmentId: string;
  afterGap?: boolean;
}

export interface SpeakerSuggestion {
  key: string;
  kind: 'merge' | 'name';
  speakerId: SpeakerId;
  targetSpeakerId?: SpeakerId;
  name?: string;
  reason: string;
  evidenceSegmentId: string;
}

export interface ResolvedTranscriptLine {
  id: string;
  channel: AudioChannel;
  rawSpeakerId: SpeakerId;
  canonicalSpeakerId: SpeakerId;
  displayName: string;
  colorIndex: string;
  startMs: number;
  endMs?: number;
  text: string;
  isFinal: boolean;
}

export interface MeetingState {
  meetingId: string | null;
  streamToken: string | null;
  ownerToken: string | null;
  title: string;
  userName: string;
  language: string;
  roster: string[];

  connectionState: ConnectionState;
  segments: TranscriptEvent[];
  moments: Moment[];
  gaps: GapSegment[];

  speakers: Record<string, SpeakerRecord>;
  segmentSpeakerOverrides: Record<string, SpeakerId | null>;
  editStack: SpeakerEdit[];
  pendingNamePrompts: PendingNamePrompt[];
  speakerSuggestions: SpeakerSuggestion[];
  dismissedSuggestionKeys: Record<string, true>;
  skippedNamePromptIds: Record<string, true>;
  skippedSegmentIds: Record<string, true>;

  latencyMs: number;
  latencyDetails?: { p50?: number; p95?: number };

  speakerOverrides: Record<string, string>;

  micLevel: number;
  tabLevel: number;
  isMicMuted: boolean;

  // Actions
  setMeetingMetadata: (data: {
    meetingId: string;
    streamToken: string;
    ownerToken: string;
    title: string;
    userName: string;
    language: string;
    roster?: string[];
  }) => void;
  setRoster: (roster: string[]) => void;
  setConnectionState: (state: ConnectionState) => void;
  upsertTranscript: (event: TranscriptEvent) => void;
  addMoment: (moment: Moment) => void;
  addGap: (gap: GapSegment) => void;
  setLatency: (latencyMs: number, details?: { p50?: number; p95?: number }) => void;
  setSpeakerOverride: (original: string, override: string) => void;
  setSpeakers: (speakersList: SpeakerRecord[]) => void;
  upsertTentativeSpeaker: (speaker: SpeakerRecord) => void;
  retractTentativeSpeaker: (speakerId: SpeakerId, mergedIntoId?: SpeakerId) => void;
  enqueueSpeakerNew: (prompt: {
    speaker: SpeakerRecord;
    triggeringSegmentId: string;
    quote: string;
  }) => void;
  dismissNamePrompt: (speakerId: SpeakerId) => void;
  addSpeakerSuggestion: (s: Omit<SpeakerSuggestion, 'key'>) => void;
  dismissSpeakerSuggestion: (key: string) => void;
  renameSpeakerOptimistic: (
    speakerId: SpeakerId,
    name: string,
    options?: { force?: boolean; onError?: (msg: string) => void }
  ) => Promise<boolean>;
  mergeSpeakerOptimistic: (
    from: SpeakerId,
    into: SpeakerId,
    options?: { force?: boolean; onError?: (msg: string) => void }
  ) => Promise<boolean>;
  reassignLinesOptimistic: (
    segmentIds: string[],
    toSpeakerId: SpeakerId,
    options?: { onError?: (msg: string) => void }
  ) => Promise<boolean>;
  undoLastSpeakerEdit: (options?: { onError?: (msg: string) => void }) => Promise<boolean>;
  setLevels: (channel: AudioChannel, level: number) => void;
  setMicMuted: (isMuted: boolean) => void;
  toggleMicMuted: () => void;
  reset: () => void;
}

function getGatewayUrl(): string {
  return process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export const useMeetingStore = create<MeetingState>((set, get) => ({
  meetingId: null,
  streamToken: null,
  ownerToken: null,
  title: 'Untitled Meeting',
  userName: 'You',
  language: 'en',
  roster: [],

  connectionState: 'closed',
  segments: [],
  moments: [],
  gaps: [],

  speakers: {},
  segmentSpeakerOverrides: {},
  editStack: [],
  pendingNamePrompts: [],
  speakerSuggestions: [],
  dismissedSuggestionKeys: {},
  skippedNamePromptIds: {},
  skippedSegmentIds: {},

  latencyMs: 0,
  latencyDetails: undefined,

  speakerOverrides: {},

  micLevel: 0,
  tabLevel: 0,
  isMicMuted: false,

  setMeetingMetadata: (data) =>
    set((state) => ({
      meetingId: data.meetingId,
      streamToken: data.streamToken,
      ownerToken: data.ownerToken,
      title: data.title,
      userName: data.userName,
      language: data.language,
      roster: data.roster ?? state.roster
    })),

  setRoster: (roster) => set({ roster }),

  setConnectionState: (connectionState) => set({ connectionState }),

  upsertTranscript: (event) =>
    set((state) => {
      const nextSpeakers = { ...state.speakers };
      if (event.speakerId && !nextSpeakers[event.speakerId]) {
        nextSpeakers[event.speakerId] = {
          id: event.speakerId,
          firstSeenMs: event.startMs,
          color: String(Object.keys(nextSpeakers).length),
          displayName: event.channel === 'mic' ? state.userName || 'You' : null,
          aliasOf: null
        };
      }

      let segments = [...state.segments];
      if (event.isFinal) {
        segments = segments.filter(
          (s) => s.isFinal || s.channel !== event.channel || s.id === event.id
        );
      }

      const existingIndex = segments.findIndex((s) => s.id === event.id);
      const sameChannelInterim = segments.findIndex(
        (s) => !s.isFinal && s.channel === event.channel
      );

      if (existingIndex >= 0) {
        segments[existingIndex] = event;
      } else if (!event.isFinal && sameChannelInterim >= 0) {
        segments[sameChannelInterim] = event;
      } else {
        if (event.isFinal) {
          for (let i = segments.length - 1; i >= 0; i--) {
            if (!segments[i].isFinal && segments[i].channel === event.channel) {
              segments.splice(i, 1);
            }
          }
        }
        segments.push(event);
        segments.sort((a, b) => a.startMs - b.startMs);
      }

      let pendingNamePrompts = state.pendingNamePrompts;
      const speakerId = event.speakerId;
      if (
        event.isFinal &&
        speakerId &&
        speakerId.startsWith('tab:') &&
        countWords(event.text) >= 2 &&
        !nextSpeakers[speakerId]?.displayName?.trim() &&
        !state.skippedSegmentIds[event.id] &&
        !pendingNamePrompts.some((p) => p.speakerId === speakerId)
      ) {
        pendingNamePrompts = [
          ...pendingNamePrompts,
          {
            speakerId,
            quote: event.text,
            triggeringSegmentId: event.id
          }
        ];
      }

      return { segments, speakers: nextSpeakers, pendingNamePrompts };
    }),

  addMoment: (moment) =>
    set((state) => ({
      moments: [...state.moments, moment].sort((a, b) => a.atMs - b.atMs)
    })),

  addGap: (gap) =>
    set((state) => ({
      gaps: [...state.gaps, gap].sort((a, b) => a.startMs - b.startMs)
    })),

  setLatency: (latencyMs, latencyDetails) => set({ latencyMs, latencyDetails }),

  setSpeakerOverride: (original, override) =>
    set((state) => {
      const updatedSegments = state.segments.map((seg) =>
        seg.speaker === original ? { ...seg, speaker: override } : seg
      );
      return {
        speakerOverrides: {
          ...state.speakerOverrides,
          [original]: override
        },
        segments: updatedSegments
      };
    }),

  setSpeakers: (speakersList) =>
    set((state) => {
      const next: Record<string, SpeakerRecord> = {};
      for (const spk of speakersList) {
        const prev = state.speakers[spk.id];
        if (
          prev &&
          prev.displayName === spk.displayName &&
          prev.aliasOf === spk.aliasOf &&
          prev.color === spk.color &&
          prev.firstSeenMs === spk.firstSeenMs
        ) {
          next[spk.id] = prev;
        } else {
          next[spk.id] = spk;
        }
      }
      return { speakers: next };
    }),

  upsertTentativeSpeaker: (speaker) =>
    set((state) => {
      if (state.speakers[speaker.id]) return state;
      return {
        speakers: {
          ...state.speakers,
          [speaker.id]: { ...speaker, tentative: true }
        }
      };
    }),

  retractTentativeSpeaker: (speakerId) =>
    set((state) => {
      const existing = state.speakers[speakerId];
      if (!existing || !existing.tentative || existing.displayName || existing.aliasOf) {
        return state;
      }
      const nextSpeakers = { ...state.speakers };
      delete nextSpeakers[speakerId];
      return { speakers: nextSpeakers };
    }),

  enqueueSpeakerNew: ({ speaker, triggeringSegmentId, quote }) =>
    set((state) => {
      const prev = state.speakers[speaker.id];
      const mergedSpeaker: SpeakerRecord = prev
        ? {
            ...speaker,
            displayName: prev.displayName ?? speaker.displayName,
            aliasOf: prev.aliasOf ?? speaker.aliasOf,
            tentative: false
          }
        : { ...speaker, tentative: false };
      const nextSpeakers = {
        ...state.speakers,
        [speaker.id]: mergedSpeaker
      };

      // Never prompt for mic channel, already-named speakers, or 1-word fillers
      if (
        !speaker.id.startsWith('tab:') ||
        Boolean(speaker.displayName?.trim()) ||
        countWords(quote) < 2 ||
        state.skippedSegmentIds[triggeringSegmentId] ||
        state.pendingNamePrompts.some((p) => p.speakerId === speaker.id)
      ) {
        return { speakers: nextSpeakers };
      }

      const hadRecentTabGap = state.gaps.some(
        (g) =>
          g.endMs - g.startMs > 3000 &&
          speaker.firstSeenMs >= g.endMs &&
          speaker.firstSeenMs - g.endMs <= 10_000
      );

      return {
        speakers: nextSpeakers,
        pendingNamePrompts: [
          ...state.pendingNamePrompts,
          { speakerId: speaker.id, triggeringSegmentId, quote, afterGap: hadRecentTabGap }
        ]
      };
    }),

  dismissNamePrompt: (speakerId) =>
    set((state) => {
      const skipped = state.pendingNamePrompts.find((p) => p.speakerId === speakerId);
      const nextSkippedSegments = skipped
        ? { ...state.skippedSegmentIds, [skipped.triggeringSegmentId]: true as const }
        : state.skippedSegmentIds;
      return {
        pendingNamePrompts: state.pendingNamePrompts.filter((p) => p.speakerId !== speakerId),
        skippedSegmentIds: nextSkippedSegments
      };
    }),

  addSpeakerSuggestion: (s) =>
    set((state) => {
      const key = `${s.kind}:${s.speakerId}:${s.targetSpeakerId ?? s.name ?? ''}`;
      if (
        state.dismissedSuggestionKeys[key] ||
        state.speakerSuggestions.some((existing) => existing.key === key)
      ) {
        return {};
      }
      return {
        speakerSuggestions: [...state.speakerSuggestions, { ...s, key }]
      };
    }),

  dismissSpeakerSuggestion: (key) =>
    set((state) => ({
      speakerSuggestions: state.speakerSuggestions.filter((s) => s.key !== key),
      dismissedSuggestionKeys: { ...state.dismissedSuggestionKeys, [key]: true }
    })),

  renameSpeakerOptimistic: async (speakerId, name, options) => {
    const state = get();
    const prevSpeakers = state.speakers;
    const prevEditStack = state.editStack;
    const prevPrompts = state.pendingNamePrompts;
    const target = state.speakers[speakerId];

    const optimisticEdit: SpeakerEdit = {
      id: `opt-${Date.now()}`,
      meetingId: state.meetingId || 'local',
      at: new Date().toISOString(),
      type: 'rename',
      payload: {
        speakerId,
        displayName: name,
        prevDisplayName: target?.displayName ?? null
      }
    };

    const nextState = applyEdit(
      { speakers: state.speakers, segmentOverrides: state.segmentSpeakerOverrides },
      optimisticEdit
    );

    set({
      speakers: nextState.speakers,
      editStack: [...state.editStack, optimisticEdit],
      pendingNamePrompts: state.pendingNamePrompts.filter((p) => p.speakerId !== speakerId)
    });

    if (!state.meetingId || !state.ownerToken) {
      return true;
    }

    try {
      const qs = options?.force ? '?force=true' : '';
      const res = await fetch(
        `${getGatewayUrl()}/meetings/${state.meetingId}/speakers/${encodeURIComponent(speakerId)}/rename${qs}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-owner-token': state.ownerToken
          },
          body: JSON.stringify({ name })
        }
      );

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errBody.message || `Rename failed (${res.status})`);
      }

      const data = (await res.json()) as { speakers?: SpeakerRecord[]; edit?: SpeakerEdit };
      if (data.speakers) {
        get().setSpeakers(data.speakers);
      }
      if (data.edit) {
        set((s) => ({
          editStack: s.editStack.map((e) => (e.id === optimisticEdit.id ? data.edit! : e))
        }));
      }
      return true;
    } catch (err) {
      set({
        speakers: prevSpeakers,
        editStack: prevEditStack,
        pendingNamePrompts: prevPrompts
      });
      options?.onError?.(err instanceof Error ? err.message : 'Rename failed');
      return false;
    }
  },

  mergeSpeakerOptimistic: async (from, into, options) => {
    const state = get();
    const prevSpeakers = state.speakers;
    const prevEditStack = state.editStack;
    const prevPrompts = state.pendingNamePrompts;

    const source = state.speakers[from];
    const target = state.speakers[into];
    const shouldCarry = !target?.displayName?.trim() && Boolean(source?.displayName?.trim());

    const optimisticEdit: SpeakerEdit = {
      id: `opt-${Date.now()}`,
      meetingId: state.meetingId || 'local',
      at: new Date().toISOString(),
      type: 'merge',
      payload: {
        sourceId: from,
        targetId: into,
        prevAliasOf: source?.aliasOf ?? null,
        ...(shouldCarry
          ? {
              prevTargetDisplayName: target?.displayName ?? null,
              carriedDisplayName: source?.displayName ?? null
            }
          : {})
      }
    };

    try {
      const nextState = applyEdit(
        { speakers: state.speakers, segmentOverrides: state.segmentSpeakerOverrides },
        optimisticEdit
      );
      set({
        speakers: nextState.speakers,
        editStack: [...state.editStack, optimisticEdit],
        pendingNamePrompts: state.pendingNamePrompts.filter((p) => p.speakerId !== from)
      });
    } catch (err) {
      options?.onError?.(err instanceof Error ? err.message : 'Merge failed');
      return false;
    }

    if (!state.meetingId || !state.ownerToken) {
      return true;
    }

    try {
      const qs = options?.force ? '?force=true' : '';
      const res = await fetch(
        `${getGatewayUrl()}/meetings/${state.meetingId}/speakers/merge${qs}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-owner-token': state.ownerToken
          },
          body: JSON.stringify({ from, into })
        }
      );

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errBody.message || `Merge failed (${res.status})`);
      }

      const data = (await res.json()) as { speakers?: SpeakerRecord[]; edit?: SpeakerEdit };
      if (data.speakers) {
        get().setSpeakers(data.speakers);
      }
      if (data.edit) {
        set((s) => ({
          editStack: s.editStack.map((e) => (e.id === optimisticEdit.id ? data.edit! : e))
        }));
      }
      return true;
    } catch (err) {
      set({
        speakers: prevSpeakers,
        editStack: prevEditStack,
        pendingNamePrompts: prevPrompts
      });
      options?.onError?.(err instanceof Error ? err.message : 'Merge failed');
      return false;
    }
  },

  reassignLinesOptimistic: async (segmentIds, toSpeakerId, options) => {
    const state = get();
    const prevOverrides = state.segmentSpeakerOverrides;
    const prevEditStack = state.editStack;

    const capturedPrev: Record<string, SpeakerId | null> = {};
    for (const id of segmentIds) {
      capturedPrev[id] = state.segmentSpeakerOverrides[id] ?? null;
    }

    const optimisticEdit: SpeakerEdit = {
      id: `opt-${Date.now()}`,
      meetingId: state.meetingId || 'local',
      at: new Date().toISOString(),
      type: 'reassign_lines',
      payload: {
        segmentIds,
        targetSpeakerId: toSpeakerId,
        prevOverrides: capturedPrev
      }
    };

    const nextState = applyEdit(
      { speakers: state.speakers, segmentOverrides: state.segmentSpeakerOverrides },
      optimisticEdit
    );

    set({
      segmentSpeakerOverrides: nextState.segmentOverrides,
      editStack: [...state.editStack, optimisticEdit]
    });

    if (!state.meetingId || !state.ownerToken) {
      return true;
    }

    try {
      const res = await fetch(
        `${getGatewayUrl()}/meetings/${state.meetingId}/segments/reassign`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-owner-token': state.ownerToken
          },
          body: JSON.stringify({ segmentIds, toSpeakerId })
        }
      );

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errBody.message || `Reassign failed (${res.status})`);
      }

      const data = (await res.json()) as { edit?: SpeakerEdit };
      if (data.edit) {
        set((s) => ({
          editStack: s.editStack.map((e) => (e.id === optimisticEdit.id ? data.edit! : e))
        }));
      }
      return true;
    } catch (err) {
      set({
        segmentSpeakerOverrides: prevOverrides,
        editStack: prevEditStack
      });
      options?.onError?.(err instanceof Error ? err.message : 'Reassign failed');
      return false;
    }
  },

  undoLastSpeakerEdit: async (options) => {
    const state = get();
    if (state.editStack.length === 0) return false;

    const lastEdit = state.editStack[state.editStack.length - 1];
    const prevSpeakers = state.speakers;
    const prevOverrides = state.segmentSpeakerOverrides;
    const prevEditStack = state.editStack;

    const nextState = undoEdit(
      { speakers: state.speakers, segmentOverrides: state.segmentSpeakerOverrides },
      lastEdit
    );

    set({
      speakers: nextState.speakers,
      segmentSpeakerOverrides: nextState.segmentOverrides,
      editStack: state.editStack.slice(0, -1)
    });

    if (!state.meetingId || !state.ownerToken) {
      return true;
    }

    try {
      const res = await fetch(
        `${getGatewayUrl()}/meetings/${state.meetingId}/speakers/undo`,
        {
          method: 'POST',
          headers: {
            'x-owner-token': state.ownerToken
          }
        }
      );

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errBody.message || `Undo failed (${res.status})`);
      }

      const data = (await res.json()) as { speakers?: SpeakerRecord[] };
      if (data.speakers) {
        get().setSpeakers(data.speakers);
      }
      return true;
    } catch (err) {
      set({
        speakers: prevSpeakers,
        segmentSpeakerOverrides: prevOverrides,
        editStack: prevEditStack
      });
      options?.onError?.(err instanceof Error ? err.message : 'Undo failed');
      return false;
    }
  },

  setLevels: (channel, level) =>
    set(() => (channel === 'mic' ? { micLevel: level } : { tabLevel: level })),

  setMicMuted: (isMicMuted) => set({ isMicMuted }),

  toggleMicMuted: () => set((state) => ({ isMicMuted: !state.isMicMuted })),

  reset: () =>
    set({
      meetingId: null,
      streamToken: null,
      ownerToken: null,
      title: 'Untitled Meeting',
      userName: 'You',
      language: 'en',
      roster: [],
      connectionState: 'closed',
      segments: [],
      moments: [],
      gaps: [],
      speakers: {},
      segmentSpeakerOverrides: {},
      editStack: [],
      pendingNamePrompts: [],
      skippedNamePromptIds: {},
      skippedSegmentIds: {},
      speakerSuggestions: [],
      dismissedSuggestionKeys: {},
      latencyMs: 0,
      latencyDetails: undefined,
      speakerOverrides: {},
      micLevel: 0,
      tabLevel: 0,
      isMicMuted: false
    })
}));

/**
 * Memoized selector resolving speaker labels at read time via @wrapup/shared resolveSpeaker.
 * Interim lines never flip displayed speaker: they inherit the previous line's speaker muted.
 */
export function resolveSegmentsList(
  segments: TranscriptEvent[],
  speakers: Record<string, SpeakerRecord>,
  segmentSpeakerOverrides: Record<string, SpeakerId | null>
): ResolvedTranscriptLine[] {
  const lines: ResolvedTranscriptLine[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const fallbackRawId = (seg.channel === 'mic' ? 'mic:0' : 'tab:0') as SpeakerId;
    const rawSpeakerId = (seg.speakerId ?? fallbackRawId) as SpeakerId;
    const overrideId = segmentSpeakerOverrides[seg.id] ?? seg.segmentSpeakerOverride ?? null;

    if (!seg.isFinal && lines.length > 0) {
      const prev = lines[lines.length - 1];
      lines.push({
        id: seg.id,
        channel: seg.channel,
        rawSpeakerId,
        canonicalSpeakerId: prev.canonicalSpeakerId,
        displayName: prev.displayName,
        colorIndex: prev.colorIndex,
        startMs: seg.startMs,
        endMs: seg.endMs,
        text: seg.text,
        isFinal: false
      });
      continue;
    }

    const resolved = resolveSpeaker(
      { speakerId: rawSpeakerId, segmentSpeakerOverride: overrideId },
      speakers
    );
    const canonicalRec = speakers[resolved.canonicalId];
    const colorIndex = canonicalRec?.color ?? (seg.channel === 'mic' ? '0' : '1');

    lines.push({
      id: seg.id,
      channel: seg.channel,
      rawSpeakerId,
      canonicalSpeakerId: resolved.canonicalId,
      displayName: speakers[resolved.canonicalId]
        ? resolved.displayName
        : seg.speaker || resolved.displayName,
      colorIndex,
      startMs: seg.startMs,
      endMs: seg.endMs,
      text: seg.text,
      isFinal: seg.isFinal
    });
  }

  return lines;
}

export function useResolvedSegments(): ResolvedTranscriptLine[] {
  const segments = useMeetingStore((s) => s.segments);
  const speakers = useMeetingStore((s) => s.speakers);
  const overrides = useMeetingStore((s) => s.segmentSpeakerOverrides);

  return useMemo(
    () => resolveSegmentsList(segments, speakers, overrides),
    [segments, speakers, overrides]
  );
}
