import {
  AudioChannel,
  SpeakerId,
  SpeakerRecord,
  resolveSpeaker
} from '@wrapup/shared';
import { config } from '../config.js';
import { upsertSpeaker, listSpeakersByMeeting } from '../db/repos/speakers.js';

export interface SpeakerNewEvent {
  type: 'speaker_new';
  speaker: SpeakerRecord;
  triggeringSegmentId: string;
  quote: string;
}

export interface SpeakerHintEvent {
  type: 'speaker_hint';
  speaker: SpeakerRecord;
  segmentId: string;
  quote: string;
}

export interface SpeakerRetractedEvent {
  type: 'speaker_retracted';
  speakerId: SpeakerId;
  mergedIntoId?: SpeakerId;
}

export interface SpeakerTrackerDeps {
  persistSpeaker?: (meetingId: string, speaker: SpeakerRecord) => Promise<void>;
  loadSpeakers?: (meetingId: string) => Promise<SpeakerRecord[]>;
  fillerTokens?: readonly string[];
}

export interface SpeakerTrackerOptions {
  meetingId: string;
  userName?: string;
  sharedMicMode?: boolean;
  deps?: SpeakerTrackerDeps;
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function isSingleFillerToken(text: string, fillerSet: ReadonlySet<string>): boolean {
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return tokens.length === 1 && fillerSet.has(tokens[0]);
}

/**
 * Tracks stable internal SpeakerIds ("mic:0", "tab:0", "tab:1", ...) per meeting.
 * - Maps Deepgram raw speaker integers in order of first appearance.
 * - Mic channel is NEVER assigned a "tab:N" ID.
 * - Creates a tentative speaker ('speaker_hint') when an unseen ID appears in 2 consecutive interims.
 * - Confirms on FINAL and emits 'speaker_new' once >= 1s of speech OR >= 2 words (never for a single filler).
 * - Supports DB restore on WebSocket reconnect so IDs never renumber.
 */
export class SpeakerTracker {
  public readonly meetingId: string;
  public userName: string;
  public readonly sharedMicMode: boolean;

  private speakers: Map<SpeakerId, SpeakerRecord> = new Map();
  private rawToSpeakerId: Map<string, SpeakerId> = new Map();
  private nextIndexByChannel: Record<AudioChannel, number> = { mic: 0, tab: 0 };
  private creationOrder = 0;
  private announcedSpeakers: Set<SpeakerId> = new Set();
  private finalWordCountBySpeaker: Map<SpeakerId, number> = new Map();
  private finalSpeechMsBySpeaker: Map<SpeakerId, number> = new Map();
  private consecutiveInterimCounts: Map<string, number> = new Map();
  private lastInterimRawKeyByChannel: Partial<Record<AudioChannel, string>> = {};
  private fillerSet: Set<string>;

  private persistSpeaker: (meetingId: string, speaker: SpeakerRecord) => Promise<void>;
  private loadSpeakers: (meetingId: string) => Promise<SpeakerRecord[]>;

  constructor(options: SpeakerTrackerOptions) {
    this.meetingId = options.meetingId;
    this.userName = options.userName || 'You';
    this.sharedMicMode = options.sharedMicMode ?? false;
    this.persistSpeaker = options.deps?.persistSpeaker ?? upsertSpeaker;
    this.loadSpeakers = options.deps?.loadSpeakers ?? listSpeakersByMeeting;
    const tokens = options.deps?.fillerTokens ?? config.SPEAKER_FILLER_TOKENS;
    this.fillerSet = new Set(tokens.map((t) => t.toLowerCase()));
  }

  /**
   * Restores speaker state from DB so a client reconnecting within 60s
   * continues with identical SpeakerIds and color indices.
   */
  async restoreFromDb(): Promise<void> {
    const existing = await this.loadSpeakers(this.meetingId);
    for (const rec of existing) {
      this.speakers.set(rec.id, rec);
      this.announcedSpeakers.add(rec.id);

      const [ch, idxStr] = rec.id.split(':') as [AudioChannel, string];
      const idx = Number.parseInt(idxStr, 10);
      if ((ch === 'mic' || ch === 'tab') && Number.isFinite(idx)) {
        this.rawToSpeakerId.set(`${ch}:${idx}`, rec.id);
        if (idx >= this.nextIndexByChannel[ch]) {
          this.nextIndexByChannel[ch] = idx + 1;
        }
      }

      const colorNum = Number.parseInt(rec.color, 10);
      if (Number.isFinite(colorNum) && colorNum >= this.creationOrder) {
        this.creationOrder = colorNum + 1;
      }
    }
  }

  /**
   * Updates the local user's display name on mic:0 (when not in sharedMicMode).
   */
  setUserName(userName: string): void {
    this.userName = userName || 'You';
    if (!this.sharedMicMode) {
      const mic0 = this.speakers.get('mic:0');
      if (mic0) {
        const updated: SpeakerRecord = { ...mic0, displayName: this.userName };
        this.speakers.set('mic:0', updated);
        this.persistSpeaker(this.meetingId, updated).catch((err) => {
          console.error('[SpeakerTracker] Failed to persist userName update:', err);
        });
      }
    }
  }

  /**
   * Retracts a tentative speaker if final diarization contradicts it.
   * NEVER retracts or modifies a speaker with a user-confirmed name or merge.
   */
  retractTentative(
    speakerId: SpeakerId,
    mergedIntoId?: SpeakerId
  ): SpeakerRetractedEvent | undefined {
    const rec = this.speakers.get(speakerId);
    if (!rec || !rec.tentative) return undefined;
    if (rec.displayName !== null || rec.aliasOf !== null) return undefined;

    this.speakers.delete(speakerId);
    for (const [k, v] of this.rawToSpeakerId.entries()) {
      if (v === speakerId) {
        this.rawToSpeakerId.delete(k);
        this.consecutiveInterimCounts.delete(k);
      }
    }
    return {
      type: 'speaker_retracted',
      speakerId,
      mergedIntoId
    };
  }

  private allocateSpeakerRecord(
    channel: AudioChannel,
    rawKey: string,
    startMs: number,
    tentative: boolean
  ): SpeakerRecord {
    let speakerId: SpeakerId;
    if (channel === 'mic' && !this.sharedMicMode) {
      speakerId = 'mic:0';
      this.nextIndexByChannel.mic = Math.max(this.nextIndexByChannel.mic, 1);
    } else {
      const nextIdx = this.nextIndexByChannel[channel]++;
      speakerId = `${channel}:${nextIdx}` as SpeakerId;
    }

    const record: SpeakerRecord = {
      id: speakerId,
      firstSeenMs: Math.max(0, startMs),
      color: String(this.creationOrder++),
      displayName: channel === 'mic' && !this.sharedMicMode ? this.userName : null,
      aliasOf: null,
      tentative
    };

    this.rawToSpeakerId.set(rawKey, speakerId);
    this.speakers.set(speakerId, record);
    return record;
  }

  /**
   * Resolves a stable SpeakerId for a channel + raw Deepgram speaker integer.
   * - On INTERIM: creates a tentative speaker ('speaker_hint') after 2 consecutive sightings
   *   of an unseen non-filler speaker, with zero DB writes on the emit path.
   * - On FINAL: confirms tentative speakers (or creates new non-filler speakers), persists
   *   asynchronously, and emits 'speaker_new' when >= 1s speech OR >= 2 words.
   */
  observeResult(params: {
    channel: AudioChannel;
    rawSpeakerIndex?: number;
    startMs: number;
    endMs?: number;
    text: string;
    segmentId: string;
    isFinal: boolean;
  }): {
    speakerId: SpeakerId;
    speakerRecord: SpeakerRecord;
    speakerHintEvent?: SpeakerHintEvent;
    speakerNewEvent?: SpeakerNewEvent;
  } {
    const { channel, rawSpeakerIndex, startMs, endMs, text, segmentId, isFinal } = params;
    const isFiller = isSingleFillerToken(text, this.fillerSet);

    // Mic channel without SHARED_MIC_MODE always maps to mic:0 (never tab:N)
    const rawKey =
      channel === 'mic' && !this.sharedMicMode
        ? 'mic:0'
        : `${channel}:${rawSpeakerIndex ?? 0}`;

    let speakerId = this.rawToSpeakerId.get(rawKey);
    let speakerHintEvent: SpeakerHintEvent | undefined;

    if (!speakerId) {
      if (!isFinal) {
        const prevRawKey = this.lastInterimRawKeyByChannel[channel];
        this.lastInterimRawKeyByChannel[channel] = rawKey;

        if (!isFiller && channel === 'tab') {
          const nextInterimCount =
            prevRawKey === rawKey ? (this.consecutiveInterimCounts.get(rawKey) ?? 0) + 1 : 1;
          this.consecutiveInterimCounts.set(rawKey, nextInterimCount);

          if (nextInterimCount >= 2) {
            const tentativeRecord = this.allocateSpeakerRecord(channel, rawKey, startMs, true);
            speakerId = tentativeRecord.id;
            speakerHintEvent = {
              type: 'speaker_hint',
              speaker: tentativeRecord,
              segmentId,
              quote: text
            };
            return {
              speakerId,
              speakerRecord: tentativeRecord,
              speakerHintEvent
            };
          }
        }

        // Provisional preview without claiming a permanent ID yet
        const provisionalId = (
          channel === 'mic' && !this.sharedMicMode
            ? 'mic:0'
            : `${channel}:${this.nextIndexByChannel[channel]}`
        ) as SpeakerId;
        return {
          speakerId: provisionalId,
          speakerRecord: {
            id: provisionalId,
            firstSeenMs: Math.max(0, startMs),
            color: String(this.creationOrder),
            displayName: channel === 'mic' && !this.sharedMicMode ? this.userName : null,
            aliasOf: null,
            tentative: true
          }
        };
      }

      // FINAL: single filler token on tab never creates a new speaker
      if (isFiller && !(channel === 'mic' && !this.sharedMicMode)) {
        const fallbackId = (`${channel}:${Math.max(0, this.nextIndexByChannel[channel] - 1)}`) as SpeakerId;
        const existingFallback = this.speakers.get(fallbackId);
        return {
          speakerId: existingFallback ? existingFallback.id : fallbackId,
          speakerRecord: existingFallback ?? {
            id: fallbackId,
            firstSeenMs: Math.max(0, startMs),
            color: String(this.creationOrder),
            displayName: null,
            aliasOf: null
          }
        };
      }

      const confirmedRecord = this.allocateSpeakerRecord(channel, rawKey, startMs, false);
      speakerId = confirmedRecord.id;
      void this.persistSpeaker(this.meetingId, confirmedRecord).catch((err) => {
        console.error('[SpeakerTracker] Failed to persist speaker:', err);
      });
    } else if (isFinal) {
      const existing = this.speakers.get(speakerId)!;
      if (existing.tentative) {
        const confirmed: SpeakerRecord = { ...existing, tentative: false };
        this.speakers.set(speakerId, confirmed);
        void this.persistSpeaker(this.meetingId, confirmed).catch((err) => {
          console.error('[SpeakerTracker] Failed to persist confirmed speaker:', err);
        });
      }
    }

    if (!isFinal) {
      this.lastInterimRawKeyByChannel[channel] = rawKey;
    }

    const speakerRecord = this.speakers.get(speakerId)!;

    // Emit 'speaker_new' on FINAL once this ID has >= 1s of speech OR >= 2 words,
    // and never for a single filler token.
    let speakerNewEvent: SpeakerNewEvent | undefined;
    if (isFinal && !this.announcedSpeakers.has(speakerId) && !isFiller) {
      const words = countWords(text);
      const speechMs = Math.max(0, (endMs ?? startMs) - startMs);
      const nextWords = (this.finalWordCountBySpeaker.get(speakerId) ?? 0) + words;
      const nextMs = (this.finalSpeechMsBySpeaker.get(speakerId) ?? 0) + speechMs;
      this.finalWordCountBySpeaker.set(speakerId, nextWords);
      this.finalSpeechMsBySpeaker.set(speakerId, nextMs);

      if (nextWords >= 2 || nextMs >= 1000) {
        this.announcedSpeakers.add(speakerId);
        speakerNewEvent = {
          type: 'speaker_new',
          speaker: speakerRecord,
          triggeringSegmentId: segmentId,
          quote: text
        };
      }
    }

    return {
      speakerId,
      speakerRecord,
      speakerHintEvent,
      speakerNewEvent
    };
  }

  /**
   * Resolves a segment's display name using the pure resolveSpeaker helper from @wrapup/shared.
   */
  resolveDisplayName(
    speakerId: SpeakerId,
    segmentSpeakerOverride?: SpeakerId | null
  ): { canonicalId: SpeakerId; displayName: string } {
    return resolveSpeaker({ speakerId, segmentSpeakerOverride }, this.speakers);
  }

  getSpeakers(): SpeakerRecord[] {
    return Array.from(this.speakers.values());
  }

  getSpeakersMap(): ReadonlyMap<SpeakerId, SpeakerRecord> {
    return this.speakers;
  }

  upsertInMemory(speaker: SpeakerRecord): void {
    this.speakers.set(speaker.id, speaker);
  }
}
