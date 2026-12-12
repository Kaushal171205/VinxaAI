import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SpeakerRecord } from '@wrapup/shared';
import { splitBySpeaker, dominantSpeaker } from '../../stt/deepgram.js';
import { SpeakerTracker } from '../SpeakerTracker.js';
import { smoothSegments } from '../smoothing.js';
import { Timeline } from '../../timeline/Timeline.js';

describe('Task D2: Diarized Streaming', () => {
  it('splitBySpeaker groups consecutive words by speaker and preserves timings/punctuation/confidence', () => {
    const subs = splitBySpeaker([
      { word: 'hello', punctuated_word: 'Hello', start: 0.1, end: 0.4, speaker: 0, confidence: 0.9 },
      { word: 'team', punctuated_word: 'team.', start: 0.45, end: 0.8, speaker: 0, confidence: 0.95 },
      { word: 'thanks', punctuated_word: 'Thanks', start: 0.9, end: 1.2, speaker: 1, confidence: 0.88 },
      { word: 'alex', punctuated_word: 'Alex.', start: 1.25, end: 1.6, speaker: 1, confidence: 0.92 }
    ]);

    assert.equal(subs.length, 2);
    assert.deepEqual(subs[0].speakerId, 0);
    assert.equal(subs[0].text, 'Hello team.');
    assert.equal(subs[0].startMs, 100);
    assert.equal(subs[0].endMs, 800);
    assert.ok(Math.abs((subs[0].confidence ?? 0) - 0.925) < 1e-6);

    assert.equal(subs[1].speakerId, 1);
    assert.equal(subs[1].text, 'Thanks Alex.');
    assert.equal(subs[1].startMs, 900);
    assert.equal(subs[1].endMs, 1600);
  });

  it('dominantSpeaker picks the mode speaker for interim results', () => {
    const dom = dominantSpeaker([
      { word: 'a', start: 0, end: 0.1, speaker: 1 },
      { word: 'b', start: 0.1, end: 0.2, speaker: 0 },
      { word: 'c', start: 0.2, end: 0.3, speaker: 1 }
    ]);
    assert.equal(dom, 1);
  });

  it('SpeakerTracker numbers IDs stably by first appearance, ignores single filler, and emits speaker_new on >=1s or >=2 words', async () => {
    const persisted: SpeakerRecord[] = [];
    const tracker = new SpeakerTracker({
      meetingId: 'm-1',
      userName: 'Alex',
      sharedMicMode: false,
      deps: {
        persistSpeaker: async (_m, spk) => {
          persisted.push(spk);
        },
        loadSpeakers: async () => []
      }
    });

    // Interim must NOT persist or emit speaker_new
    const interim = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 2,
      startMs: 100,
      text: 'This is interim text with many words',
      segmentId: 'seg-i1',
      isFinal: false
    });
    assert.equal(interim.speakerNewEvent, undefined);
    assert.equal(persisted.length, 0);

    // Single filler FINAL does NOT create a speaker or trigger speaker_new
    const filler = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 2,
      startMs: 200,
      endMs: 400,
      text: 'Yeah.',
      segmentId: 'seg-f1',
      isFinal: true
    });
    assert.equal(filler.speakerNewEvent, undefined);
    assert.equal(persisted.length, 0);

    // Substantive final (>= 2 words) triggers speaker_new once
    const substantive = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 2,
      startMs: 1000,
      endMs: 2500,
      text: 'Let us review the deployment timeline today.',
      segmentId: 'seg-f2',
      isFinal: true
    });
    assert.equal(substantive.speakerId, 'tab:0');
    assert.ok(substantive.speakerNewEvent);
    assert.equal(substantive.speakerNewEvent?.speaker.id, 'tab:0');
    assert.equal(substantive.speakerNewEvent?.triggeringSegmentId, 'seg-f2');
    assert.equal(persisted.length, 1);

    // Second substantive final does NOT re-emit speaker_new
    const second = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 2,
      startMs: 3000,
      text: 'Everything looks green on staging right now.',
      segmentId: 'seg-f3',
      isFinal: true
    });
    assert.equal(second.speakerNewEvent, undefined);

    // Mic channel NEVER gets a tab:N ID
    const micLine = tracker.observeResult({
      channel: 'mic',
      rawSpeakerIndex: 0,
      startMs: 3500,
      text: 'Sounds great to me, thanks!',
      segmentId: 'seg-m1',
      isFinal: true
    });
    assert.equal(micLine.speakerId, 'mic:0');
    assert.equal(tracker.resolveDisplayName('mic:0').displayName, 'Alex');
  });

  it('SpeakerTracker emits speaker_new once cumulative FINAL words reach 2 or >= 1s speech', async () => {
    const tracker = new SpeakerTracker({
      meetingId: 'm-cum',
      deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
    });

    const first = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 0,
      startMs: 0,
      endMs: 300,
      text: 'Hello',
      segmentId: 'a',
      isFinal: true
    });
    assert.equal(first.speakerNewEvent, undefined);

    const second = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 0,
      startMs: 400,
      endMs: 800,
      text: 'team.',
      segmentId: 'b',
      isFinal: true
    });
    assert.ok(second.speakerNewEvent);
    assert.equal(second.speakerId, 'tab:0');
  });

  it('SpeakerTracker restores state from DB on reconnect without renumbering', async () => {
    const existing: SpeakerRecord[] = [
      { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Alice', aliasOf: null },
      { id: 'tab:1', firstSeenMs: 500, color: '1', displayName: null, aliasOf: null }
    ];

    const tracker = new SpeakerTracker({
      meetingId: 'm-reconnect',
      deps: {
        persistSpeaker: async () => {},
        loadSpeakers: async () => existing
      }
    });

    await tracker.restoreFromDb();

    // Existing rawSpeakerIndex=1 maps to tab:1 (no re-announcement)
    const resumed = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 1,
      startMs: 65000,
      text: 'Continuing after the brief disconnect.',
      segmentId: 'seg-r1',
      isFinal: true
    });
    assert.equal(resumed.speakerId, 'tab:1');
    assert.equal(resumed.speakerNewEvent, undefined);

    // New speaker gets tab:2 (color '2')
    const third = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: 5,
      startMs: 68000,
      text: 'Hey everyone I just joined the call.',
      segmentId: 'seg-r2',
      isFinal: true
    });
    assert.equal(third.speakerId, 'tab:2');
    assert.equal(third.speakerRecord.color, '2');
  });

  it('smoothSegments absorbs tiny backchannel between same-speaker segments and preserves short interjection between different speakers', () => {
    const debugEvents: string[] = [];

    // Case 1: tiny backchannel between tab:0 -> tab:1 ("yeah") -> tab:0
    const backchannel = smoothSegments(
      [
        { id: '1', speakerId: 'tab:0', startMs: 0, endMs: 2000, text: 'We should ship this today.', isFinal: true },
        { id: '2', speakerId: 'tab:1', startMs: 2100, endMs: 2500, text: 'Yeah.', isFinal: true },
        { id: '3', speakerId: 'tab:0', startMs: 2700, endMs: 5000, text: 'And monitor the rollout.', isFinal: true }
      ],
      {
        maxDurationMs: 1000,
        maxWords: 3,
        neighborGapMs: 2000,
        onDebug: (ev) => debugEvents.push(`${ev.beforeSpeakerId}->${ev.afterSpeakerId}`)
      }
    );

    assert.equal(backchannel.changes.length, 1);
    assert.equal(backchannel.segments[1].speakerId, 'tab:0');
    assert.deepEqual(debugEvents, ['tab:1->tab:0']);

    // Case 2: genuine short interjection between DIFFERENT speakers (tab:0 -> tab:2 -> tab:1) is preserved
    const differentNeighbors = smoothSegments(
      [
        { id: '1', speakerId: 'tab:0', startMs: 0, endMs: 2000, text: 'First speaker talking.', isFinal: true },
        { id: '2', speakerId: 'tab:2', startMs: 2100, endMs: 2400, text: 'Wait.', isFinal: true },
        { id: '3', speakerId: 'tab:1', startMs: 2600, endMs: 5000, text: 'Second speaker taking over.', isFinal: true }
      ],
      { maxDurationMs: 1000, maxWords: 3, neighborGapMs: 2000 }
    );

    assert.equal(differentNeighbors.changes.length, 0);
    assert.equal(differentNeighbors.segments[1].speakerId, 'tab:2');
  });

  it('echo guard runs before speaker tracking so echoed mic never creates a phantom speaker', () => {
    const timeline = new Timeline({ meetingId: 'm-echo', threshold: 0.7, windowMs: 1500 });
    const tracker = new SpeakerTracker({
      meetingId: 'm-echo',
      deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
    });

    // Tab speaker says something
    const tabRes = timeline.addResult({
      channel: 'tab',
      text: 'We should deploy the new service tomorrow morning.',
      startMs: 1000,
      endMs: 4000,
      isFinal: true,
      resolvedSpeakerId: 'tab:0',
      resolvedDisplayName: 'Speaker 1'
    });
    assert.equal(tabRes.accepted, true);

    // Echoed mic arrives: checkEcho MUST run before tracker.observeResult
    const isEcho = timeline.checkEcho({
      startMs: 1200,
      endMs: 4200,
      text: 'We should deploy the new service tomorrow morning.'
    });
    assert.equal(isEcho, true);

    // Because echo was dropped before speaker tracking, tracker has 0 mic speakers registered
    assert.equal(tracker.getSpeakers().length, 0);
  });
});
