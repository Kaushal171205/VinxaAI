import { describe, it, expect } from 'vitest';
import {
  SpeakerIdSchema,
  SpeakerRecordSchema,
  SegmentSchema,
  SpeakerEditSchema,
  ClientMessageSchema,
  ServerMessageSchema,
  resolveSpeaker,
  applyEdit,
  undoEdit,
  type SpeakerRecord,
  type SpeakerState,
  type SpeakerEdit
} from '@wrapup/shared';

function makeSpeakers(): Record<string, SpeakerRecord> {
  return {
    'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: null, aliasOf: null },
    'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null },
    'tab:2': { id: 'tab:2', firstSeenMs: 300, color: '2', displayName: null, aliasOf: null }
  };
}

describe('Speaker Zod Schemas & WS Protocol', () => {
  it('validates SpeakerId format /^(mic|tab):\\d+$/', () => {
    expect(SpeakerIdSchema.safeParse('mic:0').success).toBe(true);
    expect(SpeakerIdSchema.safeParse('tab:12').success).toBe(true);
    expect(SpeakerIdSchema.safeParse('other:0').success).toBe(false);
    expect(SpeakerIdSchema.safeParse('tab:abc').success).toBe(false);
    expect(SpeakerIdSchema.safeParse('Speaker 1').success).toBe(false);
  });

  it('validates Segment, SpeakerRecord, SpeakerEdit, and new WS messages', () => {
    expect(
      SegmentSchema.safeParse({
        id: 'seg-1',
        speakerId: 'tab:0',
        speakerConfidence: 0.92,
        isFinal: true,
        startMs: 1000,
        endMs: 2500,
        text: 'Hello team',
        channel: 'tab'
      }).success
    ).toBe(true);

    expect(
      SpeakerRecordSchema.safeParse({
        id: 'tab:0',
        firstSeenMs: 1000,
        color: '0',
        displayName: 'Alice',
        aliasOf: null
      }).success
    ).toBe(true);

    expect(
      SpeakerEditSchema.safeParse({
        id: 'edit-1',
        meetingId: 'm-1',
        at: '2026-12-02T14:00:00.000Z',
        type: 'merge',
        payload: { sourceId: 'tab:1', targetId: 'tab:0', prevAliasOf: null }
      }).success
    ).toBe(true);

    expect(
      ServerMessageSchema.safeParse({
        type: 'speaker_new',
        speaker: { id: 'tab:1', firstSeenMs: 2000, color: '1', displayName: null, aliasOf: null },
        triggeringSegmentId: 'seg-2',
        quote: 'Hi there'
      }).success
    ).toBe(true);

    expect(
      ClientMessageSchema.safeParse({
        type: 'speaker_reassign',
        segmentIds: ['seg-1'],
        targetSpeakerId: 'tab:1'
      }).success
    ).toBe(true);
  });
});

describe('resolveSpeaker, applyEdit, and undoEdit', () => {
  it('follows multi-hop alias chains up to max depth 5', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Alice', aliasOf: null },
      'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: null, aliasOf: 'tab:0' },
      'tab:2': { id: 'tab:2', firstSeenMs: 300, color: '2', displayName: null, aliasOf: 'tab:1' },
      'tab:3': { id: 'tab:3', firstSeenMs: 400, color: '3', displayName: null, aliasOf: 'tab:2' },
      'tab:4': { id: 'tab:4', firstSeenMs: 500, color: '4', displayName: null, aliasOf: 'tab:3' },
      'tab:5': { id: 'tab:5', firstSeenMs: 600, color: '5', displayName: null, aliasOf: 'tab:4' },
      'tab:6': { id: 'tab:6', firstSeenMs: 700, color: '6', displayName: null, aliasOf: 'tab:5' }
    };

    // 5 hops: tab:5 -> tab:4 -> tab:3 -> tab:2 -> tab:1 -> tab:0
    expect(resolveSpeaker({ speakerId: 'tab:5' }, speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Alice'
    });

    // 6 hops stops at depth 5 (tab:1)
    expect(resolveSpeaker({ speakerId: 'tab:6' }, speakers).canonicalId).toBe('tab:1');
  });

  it('rejects alias cycles in applyEdit and terminates safely in resolveSpeaker', () => {
    const state: SpeakerState = {
      speakers: {
        'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: null, aliasOf: null },
        'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: null, aliasOf: 'tab:0' }
      },
      segmentOverrides: {}
    };

    // Self-merge rejected
    const selfMerge: SpeakerEdit = {
      id: 'e1',
      meetingId: 'm1',
      at: '2026-12-02T14:00:00.000Z',
      type: 'merge',
      payload: { sourceId: 'tab:0', targetId: 'tab:0' }
    };
    expect(() => applyEdit(state, selfMerge)).toThrow(/cycle/i);

    // 2-node cycle tab:0 -> tab:1 (when tab:1 -> tab:0) rejected
    const cycleMerge: SpeakerEdit = {
      id: 'e2',
      meetingId: 'm1',
      at: '2026-12-02T14:00:00.000Z',
      type: 'merge',
      payload: { sourceId: 'tab:0', targetId: 'tab:1' }
    };
    expect(() => applyEdit(state, cycleMerge)).toThrow(/cycle/i);

    // Corrupted cyclic map still terminates safely in resolveSpeaker
    const corrupted: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'A', aliasOf: 'tab:1' },
      'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: 'B', aliasOf: 'tab:0' }
    };
    expect(resolveSpeaker({ speakerId: 'tab:0' }, corrupted).canonicalId).toBe('tab:1');
  });

  it('gives segmentSpeakerOverride precedence over raw speakerId and its alias', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Alice', aliasOf: null },
      'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: 'Bob', aliasOf: null },
      'tab:2': { id: 'tab:2', firstSeenMs: 300, color: '2', displayName: null, aliasOf: 'tab:0' }
    };

    const resolved = resolveSpeaker(
      { speakerId: 'tab:2', segmentSpeakerOverride: 'tab:1' },
      speakers
    );
    expect(resolved).toEqual({ canonicalId: 'tab:1', displayName: 'Bob' });
  });

  it('restores original labels when undoing a merge', () => {
    const initial: SpeakerState = {
      speakers: {
        'tab:0': { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Alice', aliasOf: null },
        'tab:1': { id: 'tab:1', firstSeenMs: 200, color: '1', displayName: 'Bob', aliasOf: null }
      },
      segmentOverrides: {}
    };

    const mergeEdit: SpeakerEdit = {
      id: 'e-merge',
      meetingId: 'm1',
      at: '2026-12-02T14:00:00.000Z',
      type: 'merge',
      payload: { sourceId: 'tab:1', targetId: 'tab:0', prevAliasOf: null }
    };

    const merged = applyEdit(initial, mergeEdit);
    expect(resolveSpeaker({ speakerId: 'tab:1' }, merged.speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Alice'
    });

    const undone = undoEdit(merged, mergeEdit);
    expect(resolveSpeaker({ speakerId: 'tab:1' }, undone.speakers)).toEqual({
      canonicalId: 'tab:1',
      displayName: 'Bob'
    });
  });

  it('keeps fallback numbering stable after merge based on firstSeenMs among canonical speakers', () => {
    const state: SpeakerState = {
      speakers: makeSpeakers(),
      segmentOverrides: {}
    };

    // Before merge: tab:0 -> Speaker 1, tab:1 -> Speaker 2, tab:2 -> Speaker 3
    expect(resolveSpeaker({ speakerId: 'tab:0' }, state.speakers).displayName).toBe('Speaker 1');
    expect(resolveSpeaker({ speakerId: 'tab:1' }, state.speakers).displayName).toBe('Speaker 2');
    expect(resolveSpeaker({ speakerId: 'tab:2' }, state.speakers).displayName).toBe('Speaker 3');

    // Merge tab:1 into tab:0 -> canonical speakers are [tab:0, tab:2]
    const merged = applyEdit(state, {
      id: 'e-merge',
      meetingId: 'm1',
      at: '2026-12-02T14:00:00.000Z',
      type: 'merge',
      payload: { sourceId: 'tab:1', targetId: 'tab:0', prevAliasOf: null }
    });

    expect(resolveSpeaker({ speakerId: 'tab:0' }, merged.speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Speaker 1'
    });
    expect(resolveSpeaker({ speakerId: 'tab:1' }, merged.speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Speaker 1'
    });
    expect(resolveSpeaker({ speakerId: 'tab:2' }, merged.speakers)).toEqual({
      canonicalId: 'tab:2',
      displayName: 'Speaker 2'
    });
  });

  it('keeps target speaker name when renaming both speakers then merging source into target', () => {
    let state: SpeakerState = {
      speakers: makeSpeakers(),
      segmentOverrides: {}
    };

    state = applyEdit(state, {
      id: 'e1',
      meetingId: 'm1',
      at: '2026-12-02T14:00:00.000Z',
      type: 'rename',
      payload: { speakerId: 'tab:0', displayName: 'Alice', prevDisplayName: null }
    });

    state = applyEdit(state, {
      id: 'e2',
      meetingId: 'm1',
      at: '2026-12-02T14:00:01.000Z',
      type: 'rename',
      payload: { speakerId: 'tab:1', displayName: 'Bob', prevDisplayName: null }
    });

    state = applyEdit(state, {
      id: 'e3',
      meetingId: 'm1',
      at: '2026-12-02T14:00:02.000Z',
      type: 'merge',
      payload: { sourceId: 'tab:1', targetId: 'tab:0', prevAliasOf: null }
    });

    expect(resolveSpeaker({ speakerId: 'tab:0' }, state.speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Alice'
    });
    expect(resolveSpeaker({ speakerId: 'tab:1' }, state.speakers)).toEqual({
      canonicalId: 'tab:0',
      displayName: 'Alice'
    });
  });
});
