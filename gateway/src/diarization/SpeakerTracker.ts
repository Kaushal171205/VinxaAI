import {
  AudioChannel,
  SpeakerId,
  SpeakerRecord,
  resolveSpeaker
} from '@wrapup/shared';
import { upsertSpeaker, listSpeakersByMeeting } from '../db/repos/speakers.js';

export interface SpeakerNewEvent {
  type: 'speaker_new';
  speaker: SpeakerRecord;
  triggeringSegmentId: string;
  quote: string;
}

export interface SpeakerTrackerDeps {
  persistSpeaker?: (meetingId: string, speaker: SpeakerRecord) => Promise<void>;
  loadSpeakers?: (meetingId: string) => Promise<SpeakerRecord[]>;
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

/**
 * Tracks stable internal SpeakerIds ("mic:0", "tab:0", "tab:1", ...) per meeting.
 * - Maps Deepgram raw speaker integers in order of first appearance.
 * - Mic channel is NEVER assigned a "tab:N" ID.
 * - Defers 'speaker_new' until the ID first appears in a FINAL result with >= 4 words.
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

  private persistSpeaker: (meetingId: string, speaker: SpeakerRecord) => Promise<void>;
  private loadSpeakers: (meetingId: string) => Promise<SpeakerRecord[]>;

  constructor(options: SpeakerTrackerOptions) {
    this.meetingId = options.meetingId;
    this.userName = options.userName || 'You';
    this.sharedMicMode = options.sharedMicMode ?? false;
    this.persistSpeaker = options.deps?.persistSpeaker ?? upsertSpeaker;
    this.loadSpeakers = options.deps?.loadSpeakers ?? listSpeakersByMeeting;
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
   * Resolves a stable SpeakerId for a channel + raw Deepgram speaker integer.
   * For FINAL results, registers and persists a new SpeakerRecord on first sighting.
   * For INTERIM results, returns the existing SpeakerId (or a provisional ID without
   * persisting or mutating announced state).
   */
  observeResult(params: {
    channel: AudioChannel;
    rawSpeakerIndex?: number;
    startMs: number;
    text: string;
    segmentId: string;
    isFinal: boolean;
  }): {
    speakerId: SpeakerId;
    speakerRecord: SpeakerRecord;
    speakerNewEvent?: SpeakerNewEvent;
  } {
    const { channel, rawSpeakerIndex, startMs, text, segmentId, isFinal } = params;

    // Mic channel without SHARED_MIC_MODE always maps to mic:0 (never tab:N)
    const rawKey =
      channel === 'mic' && !this.sharedMicMode
        ? 'mic:0'
        : `${channel}:${rawSpeakerIndex ?? 0}`;

    let speakerId = this.rawToSpeakerId.get(rawKey);

    if (!speakerId) {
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
        aliasOf: null
      };

      // Interim results must not persist or trigger speaker_new; only register on FINAL
      if (!isFinal) {
        // Undo index/order increment so interim never permanently claims IDs
        this.creationOrder--;
        if (!(channel === 'mic' && !this.sharedMicMode)) {
          this.nextIndexByChannel[channel]--;
        }
        return {
          speakerId,
          speakerRecord: record
        };
      }

      this.rawToSpeakerId.set(rawKey, speakerId);
      this.speakers.set(speakerId, record);

      this.persistSpeaker(this.meetingId, record).catch((err) => {
        console.error('[SpeakerTracker] Failed to persist speaker:', err);
      });
    }

    const speakerRecord = this.speakers.get(speakerId)!;

    // Emit 'speaker_new' ONLY on FINAL results with >= 4 words, once per SpeakerId
    let speakerNewEvent: SpeakerNewEvent | undefined;
    if (isFinal && !this.announcedSpeakers.has(speakerId) && countWords(text) >= 4) {
      this.announcedSpeakers.add(speakerId);
      speakerNewEvent = {
        type: 'speaker_new',
        speaker: speakerRecord,
        triggeringSegmentId: segmentId,
        quote: text
      };
    }

    return {
      speakerId,
      speakerRecord,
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
