import { SpeakerId } from '@wrapup/shared';

export interface GroundTruthSpan {
  startMs: number;
  endMs: number;
  speaker: string;
}

export interface ScoredSegment {
  speakerId: SpeakerId | string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface DiarizationEvalMetrics {
  detectedCount: number;
  trueCount: number;
  speakerCountError: number;
  correctWords: number;
  totalWords: number;
  /** Word-level attribution under one-to-one mapping, 0–100. */
  wordMatchPct: number;
  /** True speakers covered by more than one detected ID. */
  splitIds: number;
  /** Detected IDs that overlap more than one true speaker. */
  mergedIds: number;
  flickers: number;
  /** Detected ID → true speaker (null if unassigned). */
  mapping: Record<string, string | null>;
}

export function overlapMs(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Hungarian (Kuhn–Munkres) maximum-weight assignment for a rectangular matrix.
 * Returns `colForRow[row] = col`, or -1 if the row is unassigned / zero-weight.
 */
export function hungarianMaximize(weights: number[][]): number[] {
  const rows = weights.length;
  const cols = weights[0]?.length ?? 0;
  if (rows === 0 || cols === 0) return Array.from({ length: rows }, () => -1);

  const n = Math.max(rows, cols);
  let maxVal = 0;
  for (const row of weights) {
    for (const v of row) {
      if (v > maxVal) maxVal = v;
    }
  }

  const cost: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i < rows && j < cols) return maxVal - weights[i][j];
      return maxVal;
    })
  );

  const u = Array(n + 1).fill(0);
  const v = Array(n + 1).fill(0);
  const p = Array(n + 1).fill(0);
  const way = Array(n + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(n + 1).fill(Infinity);
    const used = Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = Array.from({ length: rows }, () => -1);
  for (let j = 1; j <= n; j++) {
    const i = p[j] - 1;
    const col = j - 1;
    if (i >= 0 && i < rows && col < cols && weights[i][col] > 0) {
      assignment[i] = col;
    }
  }
  return assignment;
}

export function countFlickers(segments: ScoredSegment[]): number {
  let flickers = 0;
  for (let i = 1; i < segments.length - 1; i++) {
    const durMs = segments[i].endMs - segments[i].startMs;
    if (
      durMs < 1500 &&
      segments[i].speakerId !== segments[i - 1].speakerId &&
      segments[i + 1].speakerId === segments[i - 1].speakerId
    ) {
      flickers++;
    }
  }
  return flickers;
}

function overlapMatrix(
  detectedIds: string[],
  trueSpeakers: string[],
  segments: ScoredSegment[],
  groundTruth: GroundTruthSpan[]
): number[][] {
  return detectedIds.map((detId) =>
    trueSpeakers.map((trueSp) => {
      let sum = 0;
      for (const seg of segments) {
        if (seg.speakerId !== detId) continue;
        for (const gt of groundTruth) {
          if (gt.speaker !== trueSp) continue;
          sum += overlapMs(seg.startMs, seg.endMs, gt.startMs, gt.endMs);
        }
      }
      return sum;
    })
  );
}

function dominantTrueSpeaker(seg: ScoredSegment, groundTruth: GroundTruthSpan[]): string {
  let best = '';
  let bestOv = -1;
  for (const gt of groundTruth) {
    const ov = overlapMs(seg.startMs, seg.endMs, gt.startMs, gt.endMs);
    if (ov > bestOv) {
      bestOv = ov;
      best = gt.speaker;
    }
  }
  return best;
}

/**
 * Scores detected segments against ground-truth speaker spans.
 * Mapping is strictly one-to-one (Hungarian). Extra detected IDs from a
 * split cannot share the true speaker's label, so a split lowers word match.
 */
export function scoreDiarization(
  segments: ScoredSegment[],
  groundTruth: GroundTruthSpan[]
): DiarizationEvalMetrics {
  const detectedIds = [...new Set(segments.map((s) => String(s.speakerId)))];
  const trueSpeakers = [...new Set(groundTruth.map((g) => g.speaker))];
  const weights = overlapMatrix(detectedIds, trueSpeakers, segments, groundTruth);

  let splitIds = 0;
  for (let t = 0; t < trueSpeakers.length; t++) {
    let covering = 0;
    for (let d = 0; d < detectedIds.length; d++) {
      if ((weights[d]?.[t] ?? 0) > 0) covering++;
    }
    if (covering > 1) splitIds++;
  }

  let mergedIds = 0;
  for (let d = 0; d < detectedIds.length; d++) {
    let covering = 0;
    for (let t = 0; t < trueSpeakers.length; t++) {
      if ((weights[d]?.[t] ?? 0) > 0) covering++;
    }
    if (covering > 1) mergedIds++;
  }

  const colForRow = hungarianMaximize(weights);
  const mapping: Record<string, string | null> = {};
  for (let d = 0; d < detectedIds.length; d++) {
    const col = colForRow[d];
    mapping[detectedIds[d]] = col >= 0 ? trueSpeakers[col] : null;
  }

  let totalWords = 0;
  let correctWords = 0;
  for (const seg of segments) {
    const words = countWords(seg.text);
    totalWords += words;
    const mapped = mapping[String(seg.speakerId)];
    if (mapped && mapped === dominantTrueSpeaker(seg, groundTruth)) {
      correctWords += words;
    }
  }

  const wordMatchPct = totalWords > 0 ? (correctWords / totalWords) * 100 : 100;

  return {
    detectedCount: detectedIds.length,
    trueCount: trueSpeakers.length,
    speakerCountError: Math.abs(detectedIds.length - trueSpeakers.length),
    correctWords,
    totalWords,
    wordMatchPct,
    splitIds,
    mergedIds,
    flickers: countFlickers(segments),
    mapping
  };
}
