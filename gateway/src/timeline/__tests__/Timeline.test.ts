import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Timeline, normalizeTokens, computeTokenOverlap } from '../Timeline.js';

describe('Timeline & Speaker Correctness', () => {
  describe('Stable Speaker Mapping', () => {
    it('maps tab diarization IDs to "Speaker 1, 2, 3..." in order of first appearance', () => {
      const timeline = new Timeline({ userName: 'Alex' });

      // First tab speaker seen with diarization ID 42 -> Speaker 1
      const spkA = timeline.getSpeaker('tab', 42);
      assert.equal(spkA, 'Speaker 1');

      // Second tab speaker seen with diarization ID 10 -> Speaker 2
      const spkB = timeline.getSpeaker('tab', 10);
      assert.equal(spkB, 'Speaker 2');

      // Existing diarization ID 42 still maps to Speaker 1
      assert.equal(timeline.getSpeaker('tab', 42), 'Speaker 1');

      // Third tab speaker seen with diarization ID 99 -> Speaker 3
      const spkC = timeline.getSpeaker('tab', 99);
      assert.equal(spkC, 'Speaker 3');
    });

    it('always maps mic channel to user name (default "You")', () => {
      const timelineDefault = new Timeline();
      assert.equal(timelineDefault.getSpeaker('mic'), 'You');

      const timelineCustom = new Timeline({ userName: 'Sarah' });
      assert.equal(timelineCustom.getSpeaker('mic'), 'Sarah');
      assert.equal(timelineCustom.getSpeaker('mic', 99), 'Sarah');
    });
  });

  describe('Echo Guard', () => {
    it('normalizes tokens and calculates overlap accurately', () => {
      const tokensA = normalizeTokens('Hello, WORLD! This is a test.');
      assert.deepEqual(tokensA, ['hello', 'world', 'this', 'is', 'a', 'test']);

      const tokensB = normalizeTokens('Hello world this is great');
      const overlap = computeTokenOverlap(tokensA, tokensB);
      // 4 out of 6 tokens match ('hello', 'world', 'this', 'is') -> 4/6 = 0.6667
      assert.equal(Math.round(overlap * 100), 67);
    });

    it('case 1: drops true echo (>70% token overlap within 1.5s window)', () => {
      const timeline = new Timeline({ threshold: 0.7, windowMs: 1500 });

      // Tab speaker speaks
      const tabRes = timeline.addResult({
        channel: 'tab',
        text: 'We should deploy the new microservices architecture next Tuesday morning.',
        startMs: 1000,
        endMs: 4000,
        isFinal: true,
        speakerId: 0
      });
      assert.equal(tabRes.accepted, true);

      // Mic picks up acoustic echo from speaker/headphones (100% overlap, 200ms offset)
      const micEcho = timeline.addResult({
        channel: 'mic',
        text: 'We should deploy the new microservices architecture next Tuesday morning.',
        startMs: 1200,
        endMs: 4200,
        isFinal: true
      });

      assert.equal(micEcho.accepted, false);
      assert.equal(micEcho.echoSuppressed, true);
      assert.equal(micEcho.reason, 'echo_suppressed');

      // Timeline only contains the tab segment
      assert.equal(timeline.getFinalizedSegments().length, 1);
      assert.equal(timeline.getFinalizedSegments()[0].channel, 'tab');
    });

    it('case 2: does NOT drop genuine interruption (different text within overlapping window)', () => {
      const timeline = new Timeline({ threshold: 0.7, windowMs: 1500 });

      // Tab speaker speaks
      timeline.addResult({
        channel: 'tab',
        text: 'We should deploy the new microservices architecture next Tuesday.',
        startMs: 1000,
        endMs: 4000,
        isFinal: true,
        speakerId: 0
      });

      // Mic user interrupts with different words while tab is speaking
      const micInterruption = timeline.addResult({
        channel: 'mic',
        text: 'Wait a second, let me check the staging deployment logs first.',
        startMs: 2500,
        endMs: 4500,
        isFinal: true
      });

      assert.equal(micInterruption.accepted, true);
      assert.equal(micInterruption.echoSuppressed, undefined);

      const segments = timeline.getFinalizedSegments();
      assert.equal(segments.length, 2);
      assert.equal(segments[0].speaker, 'Speaker 1');
      assert.equal(segments[1].speaker, 'You');
    });

    it('case 3: does NOT drop short filler words like "yeah", "ok", "cool"', () => {
      const timeline = new Timeline({ threshold: 0.7, windowMs: 1500 });

      // Tab speaker speaks
      timeline.addResult({
        channel: 'tab',
        text: 'Yeah I think we should proceed with this plan right now.',
        startMs: 1000,
        endMs: 3000,
        isFinal: true,
        speakerId: 0
      });

      // Mic user gives short backchannel affirmation "yeah"
      const micFiller1 = timeline.addResult({
        channel: 'mic',
        text: 'yeah',
        startMs: 1500,
        endMs: 1900,
        isFinal: true
      });
      assert.equal(micFiller1.accepted, true);

      // Mic user says "ok cool"
      const micFiller2 = timeline.addResult({
        channel: 'mic',
        text: 'ok cool',
        startMs: 2200,
        endMs: 2600,
        isFinal: true
      });
      assert.equal(micFiller2.accepted, true);

      assert.equal(timeline.getFinalizedSegments().length, 3);
    });

    it('case 4: does NOT drop text when outside the echo time window (> 1.5s apart)', () => {
      const timeline = new Timeline({ threshold: 0.7, windowMs: 1500 });

      // Tab speaker speaks
      timeline.addResult({
        channel: 'tab',
        text: 'Please submit your pull requests by the end of this sprint.',
        startMs: 1000,
        endMs: 3000,
        isFinal: true,
        speakerId: 0
      });

      // Mic user repeats the exact same sentence 10 seconds later
      const micRepeatedLater = timeline.addResult({
        channel: 'mic',
        text: 'Please submit your pull requests by the end of this sprint.',
        startMs: 13000,
        endMs: 16000,
        isFinal: true
      });

      assert.equal(micRepeatedLater.accepted, true);
      assert.equal(timeline.getFinalizedSegments().length, 2);
    });

    it('case 5: supports custom threshold and window options', () => {
      // Set very strict threshold: 95%
      const strictTimeline = new Timeline({ threshold: 0.95, windowMs: 500 });

      strictTimeline.addResult({
        channel: 'tab',
        text: 'One two three four five six seven eight nine ten',
        startMs: 1000,
        endMs: 3000,
        isFinal: true,
        speakerId: 0
      });

      // 80% overlap is under 95% threshold -> accepted
      const partialMatch = strictTimeline.addResult({
        channel: 'mic',
        text: 'One two three four five six seven eight banana apple',
        startMs: 1200,
        endMs: 3200,
        isFinal: true
      });

      assert.equal(partialMatch.accepted, true);
    });
  });

  describe('Speaker Rename', () => {
    it('renames speaker in timeline and propagates across past and future segments', () => {
      const timeline = new Timeline({ userName: 'You' });

      timeline.addResult({
        channel: 'tab',
        text: 'First message from tab participant',
        startMs: 1000,
        endMs: 2500,
        isFinal: true,
        speakerId: 0
      });

      assert.equal(timeline.getFinalizedSegments()[0].speaker, 'Speaker 1');

      // Rename Speaker 1 to David
      timeline.renameSpeaker('Speaker 1', 'David');

      // Existing segment is updated
      assert.equal(timeline.getFinalizedSegments()[0].speaker, 'David');

      // Future segment from diarization ID 0 uses "David"
      const futureSeg = timeline.addResult({
        channel: 'tab',
        text: 'Second message from David',
        startMs: 3000,
        endMs: 4500,
        isFinal: true,
        speakerId: 0
      });

      assert.equal(futureSeg.segment?.speaker, 'David');
    });

    it('renames mic user name across existing and future segments', () => {
      const timeline = new Timeline({ userName: 'You' });

      timeline.addResult({
        channel: 'mic',
        text: 'Initial comment by host',
        startMs: 1000,
        endMs: 2000,
        isFinal: true
      });

      assert.equal(timeline.getFinalizedSegments()[0].speaker, 'You');

      timeline.renameSpeaker('You', 'Alex');

      assert.equal(timeline.getFinalizedSegments()[0].speaker, 'Alex');

      const nextMic = timeline.addResult({
        channel: 'mic',
        text: 'Follow-up comment',
        startMs: 3000,
        endMs: 4000,
        isFinal: true
      });

      assert.equal(nextMic.segment?.speaker, 'Alex');
    });
  });

  describe('Duplicate finals', () => {
    it('rejects a near-identical overlapping final instead of stacking a second line', () => {
      const timeline = new Timeline({ userName: 'You' });
      const first = timeline.addResult({
        channel: 'tab',
        text: 'We should ship the gateway tonight after the review.',
        startMs: 1000,
        endMs: 4000,
        isFinal: true,
        speakerId: 0
      });
      assert.equal(first.accepted, true);

      const dup = timeline.addResult({
        channel: 'tab',
        text: 'We should ship the gateway tonight after the review.',
        startMs: 1200,
        endMs: 4100,
        isFinal: true,
        speakerId: 0
      });
      assert.equal(dup.accepted, false);
      assert.equal(timeline.getFinalizedSegments().length, 1);
    });
  });

  describe('Two-Person Recorded Sample & timeline.txt Formatting', () => {
    it('produces correct alternating labels and formatted timeline.txt', () => {
      const timeline = new Timeline({ userName: 'You' });

      // Simulated two-person conversation: You and Speaker 1 alternating
      timeline.addResult({
        channel: 'mic',
        text: 'Hey everyone, thanks for joining today sync.',
        startMs: 12000, // 00:12
        endMs: 14500,
        isFinal: true
      });

      timeline.addResult({
        channel: 'tab',
        text: 'Hey Alex, glad to be here. Did we finalize the schema yet?',
        startMs: 15200, // 00:15
        endMs: 18000,
        isFinal: true,
        speakerId: 0
      });

      timeline.addResult({
        channel: 'mic',
        text: 'Yes, migrations are running cleanly on Neon DB.',
        startMs: 19100, // 00:19
        endMs: 22000,
        isFinal: true
      });

      timeline.addResult({
        channel: 'tab',
        text: 'Awesome, then we can proceed with the timeline integration.',
        startMs: 23400, // 00:23
        endMs: 26000,
        isFinal: true,
        speakerId: 0
      });

      const plainText = timeline.toPlainText();
      const expectedLines = [
        '[00:12] You: Hey everyone, thanks for joining today sync.',
        '[00:15] Speaker 1: Hey Alex, glad to be here. Did we finalize the schema yet?',
        '[00:19] You: Yes, migrations are running cleanly on Neon DB.',
        '[00:23] Speaker 1: Awesome, then we can proceed with the timeline integration.'
      ];

      assert.equal(plainText, expectedLines.join('\n'));
    });
  });
});
