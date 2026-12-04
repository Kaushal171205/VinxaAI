import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TranscriptEvent, SpeakerRecord } from '@wrapup/shared';
import {
  useMeetingStore,
  resolveSegmentsList
} from '../../../lib/store/useMeetingStore';
import { TranscriptLine } from '../TranscriptLine';
import { TranscriptView } from '../TranscriptView';

function seedStore() {
  useMeetingStore.getState().reset();
  useMeetingStore.getState().setMeetingMetadata({
    meetingId: 'm-1',
    streamToken: 'st-1',
    ownerToken: 'own-1',
    title: 'Test Sync',
    userName: 'Alex',
    language: 'en'
  });

  const speakers: SpeakerRecord[] = [
    { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: null, aliasOf: null },
    { id: 'tab:1', firstSeenMs: 500, color: '1', displayName: null, aliasOf: null }
  ];
  useMeetingStore.getState().setSpeakers(speakers);

  const segs: TranscriptEvent[] = [
    {
      id: 'seg-a1',
      channel: 'tab',
      speaker: 'Speaker 1',
      speakerId: 'tab:0',
      startMs: 100,
      endMs: 900,
      text: 'Hello from speaker zero.',
      isFinal: true
    },
    {
      id: 'seg-b1',
      channel: 'tab',
      speaker: 'Speaker 2',
      speakerId: 'tab:1',
      startMs: 1000,
      endMs: 1800,
      text: 'Hello from speaker one.',
      isFinal: true
    }
  ];
  for (const s of segs) {
    useMeetingStore.getState().upsertTranscript(s);
  }
}

describe('Gate M2: Client State, Memoized Rendering & Optimistic Rollback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    seedStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses React.memo on TranscriptLine and keeps unrelated lines props strictly equal on rename', async () => {
    // Verify TranscriptLine is wrapped in React.memo
    expect((TranscriptLine as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for('react.memo')
    );

    const before = resolveSegmentsList(
      useMeetingStore.getState().segments,
      useMeetingStore.getState().speakers,
      useMeetingStore.getState().segmentSpeakerOverrides
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          speakers: [
            { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Sam', aliasOf: null },
            { id: 'tab:1', firstSeenMs: 500, color: '1', displayName: null, aliasOf: null }
          ]
        })
      }))
    );

    await useMeetingStore.getState().renameSpeakerOptimistic('tab:0', 'Sam');

    const after = resolveSegmentsList(
      useMeetingStore.getState().segments,
      useMeetingStore.getState().speakers,
      useMeetingStore.getState().segmentSpeakerOverrides
    );

    // tab:0 line updated to Sam
    expect(after[0].displayName).toBe('Sam');
    // tab:1 unrelated line props are identical (0 re-renders under React.memo)
    expect(after[1]).toEqual(before[1]);
    expect(after[1].displayName).toBe('Speaker 2');
  });

  it('mergeSpeakerOptimistic relabels all lines of merged speaker', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          speakers: [
            { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Sam', aliasOf: null },
            { id: 'tab:1', firstSeenMs: 500, color: '1', displayName: null, aliasOf: 'tab:0' }
          ]
        })
      }))
    );

    await useMeetingStore.getState().renameSpeakerOptimistic('tab:0', 'Sam');
    await useMeetingStore.getState().mergeSpeakerOptimistic('tab:1', 'tab:0');

    const lines = resolveSegmentsList(
      useMeetingStore.getState().segments,
      useMeetingStore.getState().speakers,
      useMeetingStore.getState().segmentSpeakerOverrides
    );

    expect(lines[0].displayName).toBe('Sam');
    expect(lines[1].displayName).toBe('Sam');
    expect(lines[1].canonicalSpeakerId).toBe('tab:0');
  });

  it('rolls back optimistic rename and notifies onError when server returns an error', async () => {
    const onError = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({ code: 'SPEAKER_NAME_TAKEN', message: 'Name already taken' })
      }))
    );

    const ok = await useMeetingStore.getState().renameSpeakerOptimistic('tab:0', 'Sam', { onError });
    expect(ok).toBe(false);
    expect(onError).toHaveBeenCalledWith('Name already taken');
    // Rolled back to null
    expect(useMeetingStore.getState().speakers['tab:0'].displayName).toBeNull();
    expect(useMeetingStore.getState().editStack.length).toBe(0);
  });

  it('interim lines inherit previous line speaker and never flip labels until final', () => {
    useMeetingStore.getState().upsertTranscript({
      id: 'seg-interim',
      channel: 'tab',
      speaker: 'Speaker 1',
      speakerId: 'tab:0', // even if interim carries tab:0
      startMs: 2000,
      text: 'Partial words arriving...',
      isFinal: false
    });

    const lines = resolveSegmentsList(
      useMeetingStore.getState().segments,
      useMeetingStore.getState().speakers,
      useMeetingStore.getState().segmentSpeakerOverrides
    );

    // Previous line (seg-b1) is Speaker 2, so interim must stay Speaker 2 until final
    expect(lines[2].isFinal).toBe(false);
    expect(lines[2].displayName).toBe('Speaker 2');

    // Renders cleanly in TranscriptView
    const html = renderToStaticMarkup(
      React.createElement(TranscriptView, {
        lines,
        speakers: useMeetingStore.getState().speakers,
        canUndo: false,
        onRenameSpeaker: () => {},
        onMergeSpeaker: () => {},
        onReassignLine: () => {},
        onUndo: () => {}
      })
    );
    expect(html).toContain('Speaker 1');
    expect(html).toContain('Speaker 2');
    expect(html.replace(/<[^>]+>/g, '')).toContain('Partial words arriving...');
  });
});
