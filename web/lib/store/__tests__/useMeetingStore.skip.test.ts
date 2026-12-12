import { describe, it, expect, beforeEach } from 'vitest';
import { useMeetingStore } from '../useMeetingStore';

describe('useMeetingStore skip behavior', () => {
  beforeEach(() => {
    useMeetingStore.getState().reset();
  });

  it('skips only the current prompt and re-prompts when a new sound/utterance is detected', () => {
    const store = useMeetingStore.getState();

    // 1. First new sound arrives -> queues name prompt
    store.enqueueSpeakerNew({
      speaker: { id: 'tab:0', firstSeenMs: 1000, color: '0', displayName: null, aliasOf: null },
      triggeringSegmentId: 'seg-1',
      quote: 'Hello everyone on the call'
    });
    expect(useMeetingStore.getState().pendingNamePrompts).toHaveLength(1);

    // 2. User clicks Skip -> prompt is dismissed for seg-1
    useMeetingStore.getState().dismissNamePrompt('tab:0');
    expect(useMeetingStore.getState().pendingNamePrompts).toHaveLength(0);

    // 3. Re-receiving the exact same segment does NOT re-prompt
    useMeetingStore.getState().upsertTranscript({
      id: 'seg-1',
      channel: 'tab',
      speaker: 'Speaker 1',
      speakerId: 'tab:0',
      startMs: 1000,
      endMs: 2500,
      text: 'Hello everyone on the call',
      isFinal: true
    });
    expect(useMeetingStore.getState().pendingNamePrompts).toHaveLength(0);

    // 4. A new sound / utterance from an unnamed tab speaker arrives -> prompts again!
    useMeetingStore.getState().upsertTranscript({
      id: 'seg-2',
      channel: 'tab',
      speaker: 'Speaker 1',
      speakerId: 'tab:0',
      startMs: 4000,
      endMs: 6000,
      text: 'Let us discuss the Q4 roadmap',
      isFinal: true
    });
    expect(useMeetingStore.getState().pendingNamePrompts).toHaveLength(1);
    expect(useMeetingStore.getState().pendingNamePrompts[0].triggeringSegmentId).toBe('seg-2');
  });
});
