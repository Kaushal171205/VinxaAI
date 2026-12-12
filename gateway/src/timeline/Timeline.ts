import crypto from 'node:crypto';
import { AudioChannel, SpeakerId, TranscriptEvent } from '@wrapup/shared';
import { config } from '../config.js';

export interface TimelineSegment {
  id: string;
  channel: AudioChannel;
  speaker: string;
  resolvedSpeakerId?: SpeakerId;
  speakerConfidence?: number;
  startMs: number;
  endMs: number;
  text: string;
  isFinal: boolean;
  speakerId?: number;
  createdAt?: Date;
}

export interface EchoGuardOptions {
  threshold?: number;
  windowMs?: number;
  minTokensForEcho?: number;
}

export interface TimelineOptions extends EchoGuardOptions {
  userName?: string;
  meetingId?: string;
}

/**
 * Normalizes text for echo detection:
 * Lowercased, punctuation stripped, split on whitespace into tokens.
 */
export function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Calculates token overlap ratio:
 * |tokens_A ∩ tokens_B| / |tokens_A|
 */
export function computeTokenOverlap(micTokens: string[], tabTokens: string[]): number {
  if (micTokens.length === 0) return 0;
  const tabSet = new Set(tabTokens);
  let matches = 0;
  for (const token of micTokens) {
    if (tabSet.has(token)) {
      matches++;
    }
  }
  return matches / micTokens.length;
}

/**
 * Checks if two time ranges overlap or are within a given window (in milliseconds).
 */
export function isTimeRangeOverlapping(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
  windowMs: number
): boolean {
  const effectiveEndA = Math.max(startA, endA);
  const effectiveEndB = Math.max(startB, endB);

  // Overlap or gap <= windowMs
  return Math.max(startA, startB) - Math.min(effectiveEndA, effectiveEndB) <= windowMs;
}

/**
 * Timeline manages:
 * 1. Merging mic and tab streams into one ordered list by startMs
 * 2. Overlapping speech without reordering already-finalized lines
 * 3. Stable speaker mapping: tab diarization IDs -> "Speaker 1, 2, 3...", mic -> user's name
 * 4. Echo guard: suppresses mic final segment if >70% token overlap with tab segment within 1.5s
 * 5. Guarantees every line has {speaker, startMs, text}
 */
export class Timeline {
  public meetingId: string;
  public userName: string;

  private speakerMap: Map<number, string> = new Map();
  private finalizedSegments: TimelineSegment[] = [];
  private interimSegments: Map<string, TimelineSegment> = new Map();

  // Echo guard settings
  public readonly echoThreshold: number;
  public readonly echoWindowMs: number;
  public readonly minTokensForEcho: number;

  constructor(options?: TimelineOptions) {
    this.meetingId = options?.meetingId || '';
    this.userName = options?.userName || 'You';

    this.echoThreshold =
      options?.threshold ?? config.ECHO_OVERLAP_THRESHOLD ?? 0.7;
    this.echoWindowMs =
      options?.windowMs ?? config.ECHO_WINDOW_MS ?? 1500;
    this.minTokensForEcho = options?.minTokensForEcho ?? 3;
  }

  /**
   * Resolves stable speaker name:
   * - Mic channel always returns userName (default "You")
   * - Tab channel maps diarization speakerId to "Speaker 1, 2, 3..." in order of first appearance
   */
  getSpeaker(channel: AudioChannel, speakerId?: number): string {
    if (channel === 'mic') {
      return this.userName || 'You';
    }

    const spkId = speakerId ?? 0;
    if (!this.speakerMap.has(spkId)) {
      const nextNumber = this.speakerMap.size + 1;
      this.speakerMap.set(spkId, `Speaker ${nextNumber}`);
    }
    return this.speakerMap.get(spkId)!;
  }

  /**
   * Renames a speaker and updates existing timeline segments and speaker mappings
   */
  renameSpeaker(from: string, to: string): void {
    if (!from || !to || from === to) return;

    if (this.userName === from) {
      this.userName = to;
    }

    // Update stable speaker map
    for (const [id, label] of this.speakerMap.entries()) {
      if (label === from) {
        this.speakerMap.set(id, to);
      }
    }

    // Update all finalized segments
    for (const seg of this.finalizedSegments) {
      if (seg.speaker === from) {
        seg.speaker = to;
      }
    }

    // Update all interim segments
    for (const seg of this.interimSegments.values()) {
      if (seg.speaker === from) {
        seg.speaker = to;
      }
    }
  }

  /**
   * Evaluates if a candidate mic segment is an echo of a recent tab segment.
   * Returns true if echo is detected and should be suppressed.
   */
  checkEcho(micSegment: {
    startMs: number;
    endMs: number;
    text: string;
  }): boolean {
    const micTokens = normalizeTokens(micSegment.text);

    // Short filler words like "yeah", "ok", "cool", "right" must NOT be dropped
    if (micTokens.length < this.minTokensForEcho) {
      return false;
    }

    // Compare against recent finalized tab segments within echoWindowMs
    for (let i = this.finalizedSegments.length - 1; i >= 0; i--) {
      const tabSeg = this.finalizedSegments[i];
      if (tabSeg.channel !== 'tab') continue;

      // Check temporal proximity
      if (
        !isTimeRangeOverlapping(
          micSegment.startMs,
          micSegment.endMs,
          tabSeg.startMs,
          tabSeg.endMs,
          this.echoWindowMs
        )
      ) {
        // If segment is too far in the past (> 5s beyond window), break early
        if (micSegment.startMs - tabSeg.endMs > this.echoWindowMs + 5000) {
          break;
        }
        continue;
      }

      // Check token overlap
      const tabTokens = normalizeTokens(tabSeg.text);
      const overlapRatio = computeTokenOverlap(micTokens, tabTokens);

      if (overlapRatio > this.echoThreshold) {
        return true;
      }
    }

    return false;
  }

  /**
   * Adds an STT result into the timeline.
   * - Applies stable speaker mapping
   * - Performs echo guard check on mic final segments
   * - Preserves finalized line ordering
   */
  addResult(result: {
    id?: string;
    channel: AudioChannel;
    text: string;
    startMs: number;
    endMs?: number;
    isFinal: boolean;
    speakerId?: number;
    resolvedSpeakerId?: SpeakerId;
    resolvedDisplayName?: string;
    speakerConfidence?: number;
  }): {
    accepted: boolean;
    segment?: TimelineSegment;
    echoSuppressed?: boolean;
    reason?: string;
  } {
    const id = result.id || crypto.randomUUID();
    const endMs = result.endMs ?? result.startMs + Math.max(500, result.text.length * 60);

    // Echo guard for mic final segments (runs BEFORE speaker mapping/tracking)
    if (result.channel === 'mic' && result.isFinal) {
      const isEcho = this.checkEcho({
        startMs: result.startMs,
        endMs,
        text: result.text
      });

      if (isEcho) {
        console.log(
          `[EchoGuard] echo_suppressed: Dropped mic segment "${result.text}" (startMs: ${result.startMs}, endMs: ${endMs})`
        );
        return {
          accepted: false,
          echoSuppressed: true,
          reason: 'echo_suppressed'
        };
      }
    }

    const speaker = result.resolvedDisplayName ?? this.getSpeaker(result.channel, result.speakerId);

    const segment: TimelineSegment = {
      id,
      channel: result.channel,
      speaker,
      resolvedSpeakerId: result.resolvedSpeakerId,
      speakerConfidence: result.speakerConfidence,
      startMs: result.startMs,
      endMs,
      text: result.text,
      isFinal: result.isFinal,
      speakerId: result.speakerId
    };

    if (result.isFinal) {
      for (const [key, interim] of this.interimSegments) {
        if (interim.channel === result.channel) {
          this.interimSegments.delete(key);
        }
      }

      const dupIdx = this.findDuplicateFinalIndex(segment);
      if (dupIdx >= 0) {
        const existing = this.finalizedSegments[dupIdx];
        if (segment.text.trim().length > existing.text.trim().length) {
          this.finalizedSegments[dupIdx] = { ...segment, id: existing.id };
          return { accepted: true, segment: this.finalizedSegments[dupIdx] };
        }
        return { accepted: false, reason: 'duplicate_final', segment: existing };
      }

      let insertIdx = this.finalizedSegments.length;
      while (insertIdx > 0 && this.finalizedSegments[insertIdx - 1].startMs > segment.startMs) {
        insertIdx--;
      }
      this.finalizedSegments.splice(insertIdx, 0, segment);
    } else {
      this.interimSegments.set(`${result.channel}:${result.resolvedSpeakerId ?? result.speakerId ?? 'x'}`, segment);
    }

    return {
      accepted: true,
      segment
    };
  }

  private findDuplicateFinalIndex(incoming: TimelineSegment): number {
    const incomingTokens = normalizeTokens(incoming.text);
    if (incomingTokens.length < 3) return -1;

    for (let i = this.finalizedSegments.length - 1; i >= 0; i--) {
      const existing = this.finalizedSegments[i];
      if (existing.channel !== incoming.channel) continue;
      if (incoming.startMs - existing.endMs > 2500) break;
      if (
        !isTimeRangeOverlapping(
          incoming.startMs,
          incoming.endMs,
          existing.startMs,
          existing.endMs,
          1500
        )
      ) {
        continue;
      }
      const existingTokens = normalizeTokens(existing.text);
      const overlap = Math.max(
        computeTokenOverlap(incomingTokens, existingTokens),
        computeTokenOverlap(existingTokens, incomingTokens)
      );
      if (overlap >= 0.8) return i;
    }
    return -1;
  }

  /**
   * Converts finalized segments to TranscriptEvent objects for WebSocket broadcast
   */
  toTranscriptEvent(segment: TimelineSegment): TranscriptEvent {
    return {
      id: segment.id,
      channel: segment.channel,
      speaker: segment.speaker,
      ...(segment.resolvedSpeakerId ? { speakerId: segment.resolvedSpeakerId } : {}),
      ...(typeof segment.speakerConfidence === 'number'
        ? { speakerConfidence: segment.speakerConfidence }
        : {}),
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
      isFinal: segment.isFinal
    };
  }

  /**
   * Returns all finalized segments
   */
  getFinalizedSegments(): TimelineSegment[] {
    return [...this.finalizedSegments];
  }

  /**
   * Returns all segments (finalized + active interim)
   */
  getAllSegments(): TimelineSegment[] {
    return [...this.finalizedSegments, ...Array.from(this.interimSegments.values())];
  }

  /**
   * Formats the timeline as plain text:
   * e.g.:
   * [00:12] You: Hello everyone
   * [00:15] Speaker 1: Hey Alex, thanks for organizing
   */
  toPlainText(): string {
    return this.finalizedSegments
      .map((seg) => {
        const totalSec = Math.floor(seg.startMs / 1000);
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        return `[${timeStr}] ${seg.speaker}: ${seg.text}`;
      })
      .join('\n');
  }
}
