import { create } from 'zustand';
import { TranscriptEvent, Moment, AudioChannel } from '@wrapup/shared';
import { ConnectionState } from '../stream/StreamClient';

export interface MeetingState {
  meetingId: string | null;
  streamToken: string | null;
  ownerToken: string | null;
  title: string;
  userName: string;
  language: string;

  connectionState: ConnectionState;
  segments: TranscriptEvent[];
  moments: Moment[];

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
  }) => void;
  setConnectionState: (state: ConnectionState) => void;
  upsertTranscript: (event: TranscriptEvent) => void;
  addMoment: (moment: Moment) => void;
  setLatency: (latencyMs: number, details?: { p50?: number; p95?: number }) => void;
  setSpeakerOverride: (original: string, override: string) => void;
  setLevels: (channel: AudioChannel, level: number) => void;
  setMicMuted: (isMuted: boolean) => void;
  toggleMicMuted: () => void;
  reset: () => void;
}

export const useMeetingStore = create<MeetingState>((set) => ({
  meetingId: null,
  streamToken: null,
  ownerToken: null,
  title: 'Untitled Meeting',
  userName: 'You',
  language: 'en',

  connectionState: 'closed',
  segments: [],
  moments: [],

  latencyMs: 0,
  latencyDetails: undefined,

  speakerOverrides: {},

  micLevel: 0,
  tabLevel: 0,
  isMicMuted: false,

  setMeetingMetadata: (data) =>
    set({
      meetingId: data.meetingId,
      streamToken: data.streamToken,
      ownerToken: data.ownerToken,
      title: data.title,
      userName: data.userName,
      language: data.language
    }),

  setConnectionState: (connectionState) => set({ connectionState }),

  upsertTranscript: (event) =>
    set((state) => {
      const existingIndex = state.segments.findIndex((s) => s.id === event.id);

      if (existingIndex >= 0) {
        // Interim events replace earlier interim of the same utterance,
        // and final events lock it in
        const updated = [...state.segments];
        updated[existingIndex] = event;
        return { segments: updated };
      } else {
        // New segment, append and maintain chronological order
        const updated = [...state.segments, event].sort((a, b) => a.startMs - b.startMs);
        return { segments: updated };
      }
    }),

  addMoment: (moment) =>
    set((state) => ({
      moments: [...state.moments, moment].sort((a, b) => a.atMs - b.atMs)
    })),

  setLatency: (latencyMs, latencyDetails) =>
    set({ latencyMs, latencyDetails }),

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

  setLevels: (channel, level) =>
    set((state) =>
      channel === 'mic' ? { micLevel: level } : { tabLevel: level }
    ),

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
      connectionState: 'closed',
      segments: [],
      moments: [],
      latencyMs: 0,
      latencyDetails: undefined,
      micLevel: 0,
      tabLevel: 0,
      isMicMuted: false
    })
}));
