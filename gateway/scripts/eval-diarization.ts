import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpeakerId } from '@wrapup/shared';
import { SpeakerTracker } from '../src/diarization/SpeakerTracker.js';
import { smoothSegments } from '../src/diarization/smoothing.js';
import { scoreSplitCandidate } from '../src/diarization/splitDetector.js';

interface Fixture {
  name: string;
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

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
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
    confidence: number;
    hadRecentSilence?: boolean;
  }> = [];

  let speakerNewCount = 0;
  let splitSuggestionsMade = 0;
  let splitSuggestionsCorrect = 0;
  let lastTabSpeakerId: SpeakerId | null = null;

  for (let i = 0; i < fixture.sttEvents.length; i++) {
    const ev = fixture.sttEvents[i];
    const segId = `seg-${i}`;
    const obs = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: ev.rawSpeaker,
      startMs: ev.startMs,
      text: ev.text,
      segmentId: segId,
      isFinal: ev.isFinal
    });

    if (obs.speakerNewEvent) {
      speakerNewCount++;
      const prevLines = rawLines.filter((l) => l.speakerId !== obs.speakerId);
      const lastPrev = prevLines[prevLines.length - 1];
      if (lastPrev) {
        const splitRes = scoreSplitCandidate({
          candidateId: lastPrev.speakerId,
          candidateLastEndMs: lastPrev.endMs,
          candidateLastText: lastPrev.text,
          newSpeakerId: obs.speakerId,
          newSpeakerFirstMs: ev.startMs,
          newSpeakerFirstText: ev.text,
          lastActiveTabSpeakerId: lastTabSpeakerId,
          recentAvgConfidence: ev.confidence,
          hadRecentSilence: ev.hadRecentSilence,
          canonicalTabCount: tracker.getSpeakers().length,
          rosterSize: fixture.roster.length
        });
        if (splitRes.shouldSuggest) {
          splitSuggestionsMade++;
          if (fixture.expectedSplits > 0) splitSuggestionsCorrect++;
        }
      }
    }

    rawLines.push({
      id: segId,
      speakerId: obs.speakerId,
      startMs: ev.startMs,
      endMs: ev.endMs,
      text: ev.text,
      isFinal: ev.isFinal,
      confidence: ev.confidence,
      hadRecentSilence: ev.hadRecentSilence
    });
    lastTabSpeakerId = obs.speakerId;
  }

  const { segments: smoothed } = smoothSegments(rawLines);
  const trueSpeakers = new Set(fixture.groundTruth.map((g) => g.speaker));
  const detectedSpeakers = new Set(smoothed.map((s) => s.speakerId));

  // Map each detected SpeakerId to best-overlapping true speaker
  const idToTrue = new Map<SpeakerId, string>();
  for (const detId of detectedSpeakers) {
    const votes = new Map<string, number>();
    for (const seg of smoothed.filter((s) => s.speakerId === detId)) {
      for (const gt of fixture.groundTruth) {
        const ov = overlap(seg.startMs, seg.endMs, gt.startMs, gt.endMs);
        if (ov > 0) votes.set(gt.speaker, (votes.get(gt.speaker) ?? 0) + ov);
      }
    }
    let bestTrue = '';
    let bestOv = -1;
    for (const [sp, v] of votes.entries()) {
      if (v > bestOv) {
        bestOv = v;
        bestTrue = sp;
      }
    }
    idToTrue.set(detId, bestTrue);
  }

  // Word-level attribution accuracy
  let totalWords = 0;
  let correctWords = 0;
  for (const seg of smoothed) {
    const words = countWords(seg.text);
    totalWords += words;
    let bestGtSpeaker = '';
    let bestOv = -1;
    for (const gt of fixture.groundTruth) {
      const ov = overlap(seg.startMs, seg.endMs, gt.startMs, gt.endMs);
      if (ov > bestOv) {
        bestOv = ov;
        bestGtSpeaker = gt.speaker;
      }
    }
    if (idToTrue.get(seg.speakerId) === bestGtSpeaker) {
      correctWords += words;
    }
  }

  // Flickers: short (<1.5s) speaker bounce A -> B -> A
  let flickers = 0;
  for (let i = 1; i < smoothed.length - 1; i++) {
    const durMs = smoothed[i].endMs - smoothed[i].startMs;
    if (
      durMs < 1500 &&
      smoothed[i].speakerId !== smoothed[i - 1].speakerId &&
      smoothed[i + 1].speakerId === smoothed[i - 1].speakerId
    ) {
      flickers++;
    }
  }

  const falseSpeakerNew = Math.max(0, speakerNewCount - trueSpeakers.size);
  const wordAccuracy = totalWords > 0 ? ((correctWords / totalWords) * 100).toFixed(1) : '100.0';

  return {
    fixture: fixture.name,
    detected: detectedSpeakers.size,
    truth: trueSpeakers.size,
    wordAccuracyPct: wordAccuracy,
    falseSpeakerNew,
    flickers,
    splitSuggestions: `${splitSuggestionsCorrect}/${splitSuggestionsMade}`
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(__dirname, '../../samples/diarization');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

const rows = files.map((f) => {
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as Fixture;
  return evalFixture(fixture);
});

console.table(rows);
