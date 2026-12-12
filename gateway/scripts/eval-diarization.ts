import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpeakerId } from '@wrapup/shared';
import { SpeakerTracker } from '../src/diarization/SpeakerTracker.js';
import { smoothSegments } from '../src/diarization/smoothing.js';
import { scoreDiarization } from '../src/diarization/evalMetrics.js';

export type DataSource = 'SYNTHETIC' | 'REAL';

interface Fixture {
  name: string;
  source: DataSource;
  roster: string[];
  groundTruth: Array<{ startMs: number; endMs: number; speaker: string }>;
  sttEvents: Array<{
    startMs: number;
    endMs: number;
    rawSpeaker: number;
    confidence: number;
    text: string;
    isFinal: boolean;
    hadRecentSilence?: boolean;
  }>;
  expectedSplits: number;
}

function evalFixture(fixture: Fixture) {
  const tracker = new SpeakerTracker({
    meetingId: `eval-${fixture.name}`,
    deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
  });

  const rawLines: Array<{
    id: string;
    speakerId: SpeakerId;
    startMs: number;
    endMs: number;
    text: string;
    isFinal: boolean;
  }> = [];

  for (let i = 0; i < fixture.sttEvents.length; i++) {
    const ev = fixture.sttEvents[i];
    const obs = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: ev.rawSpeaker,
      startMs: ev.startMs,
      text: ev.text,
      segmentId: `seg-${i}`,
      isFinal: ev.isFinal
    });

    rawLines.push({
      id: `seg-${i}`,
      speakerId: obs.speakerId,
      startMs: ev.startMs,
      endMs: ev.endMs,
      text: ev.text,
      isFinal: ev.isFinal
    });
  }

  const { segments: smoothed } = smoothSegments(rawLines);
  const metrics = scoreDiarization(smoothed, fixture.groundTruth);

  return {
    fixture: fixture.name,
    source: fixture.source,
    detected: metrics.detectedCount,
    truth: metrics.trueCount,
    speakerCountError: metrics.speakerCountError,
    wordMatchPct: metrics.wordMatchPct.toFixed(1),
    splitIds: metrics.splitIds,
    mergedIds: metrics.mergedIds,
    flickers: metrics.flickers
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(__dirname, '../../samples/diarization');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

const rows = files.map((f) => {
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as Fixture;
  if (!fixture.source) {
    fixture.source = 'SYNTHETIC';
  }
  return evalFixture(fixture);
});

console.log('Pipeline correctness checks (synthetic STT event replay). Not measured diarization accuracy.');
console.table(rows);

export { evalFixture };
