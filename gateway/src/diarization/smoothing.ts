import { SpeakerId } from '@wrapup/shared';
import { config } from '../config.js';

export interface SmoothableSegment {
  id: string;
  speakerId: SpeakerId;
  startMs: number;
  endMs: number;
  text: string;
  isFinal: boolean;
}

export interface SmoothOptions {
  maxDurationMs?: number;
  maxWords?: number;
  neighborGapMs?: number;
  onDebug?: (event: SmoothingDebugEvent) => void;
}

export interface SmoothingDebugEvent {
  segmentId: string;
  text: string;
  beforeSpeakerId: SpeakerId;
  afterSpeakerId: SpeakerId;
  durationMs: number;
  wordCount: number;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Smooths isolated short backchannel/diarization blips between two neighboring
 * final segments of the SAME speaker within `neighborGapMs`.
 *
 * Rule: if a finalized segment has durationMs < maxDurationMs OR wordCount <= maxWords,
 * AND prev & next finalized segments within neighborGapMs share the same speakerId
 * (different from the middle segment), relabel the middle segment to that speakerId.
 */
export function smoothSegments<T extends SmoothableSegment>(
  segments: readonly T[],
  options?: SmoothOptions
): { segments: T[]; changes: SmoothingDebugEvent[] } {
  const maxDurationMs = options?.maxDurationMs ?? config.SMOOTH_MAX_DURATION_MS;
  const maxWords = options?.maxWords ?? config.SMOOTH_MAX_WORDS;
  const neighborGapMs = options?.neighborGapMs ?? config.SMOOTH_NEIGHBOR_GAP_MS;

  const result = segments.map((s) => ({ ...s }));
  const changes: SmoothingDebugEvent[] = [];

  for (let i = 1; i < result.length - 1; i++) {
    const curr = result[i];
    const prev = result[i - 1];
    const next = result[i + 1];

    if (!curr.isFinal || !prev.isFinal || !next.isFinal) {
      continue;
    }

    const durationMs = Math.max(0, curr.endMs - curr.startMs);
    const words = wordCount(curr.text);
    const isShort = durationMs < maxDurationMs || words <= maxWords;
    if (!isShort) {
      continue;
    }

    const gapFromPrev = curr.startMs - prev.endMs;
    const gapToNext = next.startMs - curr.endMs;
    if (gapFromPrev > neighborGapMs || gapToNext > neighborGapMs) {
      continue;
    }

    if (prev.speakerId === next.speakerId && curr.speakerId !== prev.speakerId) {
      const event: SmoothingDebugEvent = {
        segmentId: curr.id,
        text: curr.text,
        beforeSpeakerId: curr.speakerId,
        afterSpeakerId: prev.speakerId,
        durationMs,
        wordCount: words
      };

      curr.speakerId = prev.speakerId;
      changes.push(event);

      if (options?.onDebug) {
        options.onDebug(event);
      } else {
        console.debug(
          `[SmoothSegments] Relabeled segment ${event.segmentId} ("${event.text}"): ${event.beforeSpeakerId} -> ${event.afterSpeakerId}`
        );
      }
    }
  }

  return { segments: result, changes };
}
