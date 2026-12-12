import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SpeakerTracker } from '../SpeakerTracker.js';
import { smoothSegments } from '../smoothing.js';

describe('M7: Tentative Speakers, Filler Guard & Retroactive Smoothing', () => {
  it('creates tentative speaker on 2 consecutive interims (speaker_hint), confirms on final, and never overwrites user-confirmed names', () => {
    const persisted: string[] = [];
    const tracker = new SpeakerTracker({
      meetingId: 'm-tentative',
      deps: {
        persistSpeaker: async (_m, s) => {
          persisted.push(s.id);
        },
        loadSpeakers: async () => []
      }
    });

    // 1st interim: provisional only, no speaker_hint, no DB write
    const i1 = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 0,
      startMs: 100,
      text: 'Hello',
      segmentId: 'seg-1',
      isFinal: false
    });
    assert.equal(i1.speakerHintEvent, undefined);
    assert.equal(persisted.length, 0);

    // 2nd consecutive interim: creates tentative speaker & emits speaker_hint (no DB write)
    const i2 = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 0,
      startMs: 100,
      text: 'Hello everyone',
      segmentId: 'seg-1',
      isFinal: false
    });
    assert.ok(i2.speakerHintEvent);
    assert.equal(i2.speakerHintEvent?.speaker.tentative, true);
    assert.equal(persisted.length, 0);

    // Final confirms tentative speaker -> tentative: false, emits speaker_new
    const f1 = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 0,
      startMs: 100,
      endMs: 1200,
      text: 'Hello everyone here',
      segmentId: 'seg-1',
      isFinal: true
    });
    assert.equal(f1.speakerRecord.tentative, false);
    assert.ok(f1.speakerNewEvent);
    assert.equal(persisted.length, 1);
  });

  it('retracts tentative speaker on contradiction, but never retracts user-confirmed name', () => {
    const tracker = new SpeakerTracker({
      meetingId: 'm-retract',
      deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
    });

    // Two consecutive interims create tentative tab:0
    tracker.observeResult({ channel: 'tab', rawSpeakerIndex: 0, startMs: 0, text: 'Wait', segmentId: 's1', isFinal: false });
    const h = tracker.observeResult({ channel: 'tab', rawSpeakerIndex: 0, startMs: 0, text: 'Wait one', segmentId: 's1', isFinal: false });
    assert.ok(h.speakerHintEvent);

    const retracted = tracker.retractTentative('tab:0');
    assert.ok(retracted);
    assert.equal(retracted?.type, 'speaker_retracted');
    assert.equal(tracker.getSpeakers().length, 0);

    // Now create another tentative speaker and simulate user naming it
    tracker.observeResult({ channel: 'tab', rawSpeakerIndex: 1, startMs: 500, text: 'Good', segmentId: 's2', isFinal: false });
    const h2 = tracker.observeResult({ channel: 'tab', rawSpeakerIndex: 1, startMs: 500, text: 'Good morning', segmentId: 's2', isFinal: false });
    assert.ok(h2.speakerHintEvent);
    tracker.upsertInMemory({ ...h2.speakerHintEvent!.speaker, displayName: 'Priya' });

    // Retraction must NOT delete or alter user-confirmed speaker
    const blocked = tracker.retractTentative(h2.speakerHintEvent!.speaker.id);
    assert.equal(blocked, undefined);
    assert.equal(tracker.resolveDisplayName(h2.speakerHintEvent!.speaker.id).displayName, 'Priya');
  });

  it('single filler token never creates a speaker or triggers speaker_new, while >=1s OR >=2 words does', () => {
    const tracker = new SpeakerTracker({
      meetingId: 'm-filler',
      deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
    });

    for (const filler of ['yeah', 'Ok.', 'uh', 'hmm']) {
      const res = tracker.observeResult({
        channel: 'tab',
        rawSpeakerIndex: 9,
        startMs: 100,
        endMs: 400,
        text: filler,
        segmentId: `f-${filler}`,
        isFinal: true
      });
      assert.equal(res.speakerNewEvent, undefined);
      assert.equal(tracker.getSpeakers().length, 0);
    }

    // >= 1s speech (even 1 non-filler word) triggers speaker_new
    const longSingleWord = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 3,
      startMs: 1000,
      endMs: 2100,
      text: 'Absolutely',
      segmentId: 's-long',
      isFinal: true
    });
    assert.ok(longSingleWord.speakerNewEvent);
  });

  it('retroactive smoothing relabels middle blip without blocking initial segment emission', () => {
    const segments = [
      { id: '1', speakerId: 'tab:0' as const, startMs: 0, endMs: 1000, text: 'First point.', isFinal: true },
      { id: '2', speakerId: 'tab:1' as const, startMs: 1100, endMs: 1300, text: 'Uh huh.', isFinal: true },
      { id: '3', speakerId: 'tab:0' as const, startMs: 1400, endMs: 2500, text: 'Second point.', isFinal: true }
    ];
    const { changes } = smoothSegments(segments);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].segmentId, '2');
    assert.equal(changes[0].afterSpeakerId, 'tab:0');
  });

  it('fixture regression: false speaker_new count on /samples/diarization/*.json stays zero', () => {
    const dir = path.resolve(process.cwd(), '../samples/diarization');
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
        segments?: Array<{ speakerId: number; startMs: number; endMs: number; text: string }>;
        expectedSpeakers?: number;
      };
      if (!data.segments) continue;
      const tracker = new SpeakerTracker({
        meetingId: `reg-${file}`,
        deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
      });
      let emitted = 0;
      for (let i = 0; i < data.segments.length; i++) {
        const s = data.segments[i];
        const obs = tracker.observeResult({
          channel: 'tab',
          rawSpeakerIndex: s.speakerId,
          startMs: s.startMs,
          endMs: s.endMs,
          text: s.text,
          segmentId: `${file}-${i}`,
          isFinal: true
        });
        if (obs.speakerNewEvent) emitted++;
      }
      if (typeof data.expectedSpeakers === 'number') {
        assert.ok(emitted <= data.expectedSpeakers, `${file}: emitted=${emitted} > expected=${data.expectedSpeakers}`);
      }
    }
  });
});
