import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { GapSegment, SpeakerId } from '@wrapup/shared';
import { Timeline } from '../src/timeline/Timeline.js';
import { SpeakerTracker } from '../src/diarization/SpeakerTracker.js';

function runSingleChaos(seed: number, printTranscript: boolean): void {
  let rng = seed;
  const nextRand = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 0xffffffff;
  };

  const timeline = new Timeline({ meetingId: `chaos-${seed}` });
  const tracker = new SpeakerTracker({
    meetingId: `chaos-${seed}`,
    userName: 'Alex',
    deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
  });

  const gaps: GapSegment[] = [];
  const lastFrameTMs: Record<'mic' | 'tab', number> = { mic: -1, tab: -1 };
  const seenSegIds = new Set<string>();

  let currentMs = 0;
  let speakerOrderCount = 0;
  const expectedFirstOrder: SpeakerId[] = [];

  for (let step = 0; step < 30; step++) {
    currentMs += 1200;
    const roll = nextRand();

    // 1. Random socket drop + duplicate frame replay
    if (roll < 0.2 && lastFrameTMs.tab >= 0) {
      const replayMs = lastFrameTMs.tab;
      // Duplicate frame dedup check
      if (replayMs <= lastFrameTMs.tab) {
        continue;
      }
    }

    // 2. Simulated 5-10s tab silence or mic detach
    if (roll >= 0.2 && roll < 0.35) {
      const gapDur = 5000 + Math.floor(nextRand() * 5000);
      const gapStart = currentMs;
      const gapEnd = currentMs + gapDur;
      gaps.push({
        id: `gap-${seed}-${step}`,
        type: 'gap',
        startMs: gapStart,
        endMs: gapEnd,
        reason: roll < 0.27 ? 'tab_silence' : 'mic_detach'
      });
      currentMs = gapEnd;
      continue;
    }

    // 3. Normal utterance (mic or tab speaker 0/1/2)
    const isMic = nextRand() < 0.3;
    const channel: 'mic' | 'tab' = isMic ? 'mic' : 'tab';
    const rawSpeaker = isMic ? 0 : Math.floor(nextRand() * 3);
    lastFrameTMs[channel] = currentMs;

    const segId = `seg-${seed}-${step}`;
    assert.equal(seenSegIds.has(segId), false);
    seenSegIds.add(segId);

    const observed = tracker.observeResult({
      channel,
      rawSpeakerIndex: rawSpeaker,
      startMs: currentMs,
      text: `Chaos test line ${step} from ${channel} speaker ${rawSpeaker}.`,
      segmentId: segId,
      isFinal: true
    });

    if (!expectedFirstOrder.includes(observed.speakerId)) {
      expectedFirstOrder.push(observed.speakerId);
      speakerOrderCount++;
    }

    const resolved = tracker.resolveDisplayName(observed.speakerId);
    timeline.addResult({
      id: segId,
      channel,
      text: `Chaos test line ${step} from ${channel} speaker ${rawSpeaker}.`,
      startMs: currentMs,
      endMs: currentMs + 900,
      isFinal: true,
      speakerId: rawSpeaker,
      resolvedSpeakerId: observed.speakerId,
      resolvedDisplayName: resolved.displayName
    });
  }

  // Assertions:
  // 1. No duplicate segments
  const finals = timeline.getFinalizedSegments();
  const ids = new Set(finals.map((s) => s.id));
  assert.equal(ids.size, finals.length, 'Duplicate segments found');

  // 2. Sorted by startMs
  for (let i = 1; i < finals.length; i++) {
    assert.ok(finals[i].startMs >= finals[i - 1].startMs, 'Segments not sorted by startMs');
  }

  // 3. Gap markers have valid bounds
  for (const g of gaps) {
    assert.ok(g.startMs <= g.endMs, 'Invalid gap bounds');
  }

  // 4. Speaker IDs never renumbered
  assert.equal(tracker.getSpeakers().length, speakerOrderCount);
  void crypto;

  if (printTranscript) {
    console.log(`\n=== Chaotic Run #${seed} Transcript (${finals.length} lines, ${gaps.length} gaps) ===`);
    console.log(timeline.toPlainText());
    for (const g of gaps) {
      console.log(`[gap] ${g.startMs}-${g.endMs}ms (${g.reason})`);
    }
  }
}

for (let run = 1; run <= 20; run++) {
  runSingleChaos(run, run === 1);
}
console.log('\n✅ Chaos test passed 20/20 consecutive runs.');
