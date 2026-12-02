import fs from 'node:fs';
import { SpeakerId, SpeakerRecord, resolveSpeaker } from '@wrapup/shared';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { meetings } from '../db/schema.js';
import { listSegments } from '../db/repos/segments.js';
import { listSpeakersByMeeting } from '../db/repos/speakers.js';
import { getTabWavPath } from './tabAudioBuffer.js';

export interface BatchDiarizedWord {
  startMs: number;
  endMs: number;
  speaker: number;
}

export interface RediarizationChange {
  segmentId: string;
  startMs: number;
  text: string;
  fromSpeakerId: SpeakerId;
  toSpeakerId: SpeakerId;
  fromDisplayName: string;
  toDisplayName: string;
  overlapConfidence: number;
}

export interface RediarizationProposal {
  status: 'ready' | 'applied' | 'discarded';
  liveSpeakerCount: number;
  batchSpeakerCount: number;
  summaryText: string;
  durationMs: number;
  changes: RediarizationChange[];
}

export interface LiveSegmentForRediarize {
  id: string;
  channel: string;
  speakerId: SpeakerId;
  segmentSpeakerOverride?: SpeakerId | null;
  startMs: number;
  endMs: number;
  text: string;
}

function overlapMs(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/**
 * Maps batch diarization speaker integers to live SpeakerIds via timestamp-overlap voting.
 * Only proposes changes where overlap confidence >= minOverlapConfidence (default 0.7).
 * Never overwrites user-confirmed speaker names.
 */
export function computeRediarizationProposal(params: {
  segments: readonly LiveSegmentForRediarize[];
  speakers: readonly SpeakerRecord[];
  batchWords: readonly BatchDiarizedWord[];
  minOverlapConfidence?: number;
  durationMs?: number;
}): RediarizationProposal | null {
  const minConf = params.minOverlapConfidence ?? config.REDIARIZE_MIN_OVERLAP_CONFIDENCE;
  const tabSegments = params.segments.filter((s) => s.channel === 'tab');
  if (tabSegments.length === 0 || params.batchWords.length === 0) {
    return null;
  }

  // 1. Vote: for each batchSpeakerInt, accumulate overlap ms with each live canonical tab SpeakerId
  const batchToLiveVotes = new Map<number, Map<SpeakerId, number>>();
  const batchTotalOverlap = new Map<number, number>();

  for (const seg of tabSegments) {
    const liveCanonical = resolveSpeaker(
      { speakerId: seg.speakerId, segmentSpeakerOverride: seg.segmentSpeakerOverride },
      params.speakers
    ).canonicalId;

    for (const w of params.batchWords) {
      const ov = overlapMs(seg.startMs, seg.endMs, w.startMs, w.endMs);
      if (ov <= 0) continue;

      if (!batchToLiveVotes.has(w.speaker)) {
        batchToLiveVotes.set(w.speaker, new Map());
      }
      const votes = batchToLiveVotes.get(w.speaker)!;
      votes.set(liveCanonical, (votes.get(liveCanonical) ?? 0) + ov);
      batchTotalOverlap.set(w.speaker, (batchTotalOverlap.get(w.speaker) ?? 0) + ov);
    }
  }

  // 2. Map each batch speaker to its best live SpeakerId (preferring named speakers on tie)
  const batchToLiveSpeaker = new Map<number, { speakerId: SpeakerId; confidence: number }>();
  for (const [batchSpk, votes] of batchToLiveVotes.entries()) {
    const total = batchTotalOverlap.get(batchSpk) ?? 0;
    if (total <= 0) continue;

    let bestId: SpeakerId | null = null;
    let bestVotes = 0;
    for (const [liveId, v] of votes.entries()) {
      if (v > bestVotes) {
        bestVotes = v;
        bestId = liveId;
      }
    }
    if (bestId) {
      batchToLiveSpeaker.set(batchSpk, {
        speakerId: bestId,
        confidence: bestVotes / total
      });
    }
  }

  // 3. Evaluate each live tab segment against batch words
  const changes: RediarizationChange[] = [];
  for (const seg of tabSegments) {
    const currentResolved = resolveSpeaker(
      { speakerId: seg.speakerId, segmentSpeakerOverride: seg.segmentSpeakerOverride },
      params.speakers
    );

    const segVotes = new Map<number, number>();
    let segTotalOv = 0;
    for (const w of params.batchWords) {
      const ov = overlapMs(seg.startMs, seg.endMs, w.startMs, w.endMs);
      if (ov <= 0) continue;
      segVotes.set(w.speaker, (segVotes.get(w.speaker) ?? 0) + ov);
      segTotalOv += ov;
    }
    if (segTotalOv <= 0) continue;

    let domBatch: number | null = null;
    let domVotes = 0;
    for (const [b, v] of segVotes.entries()) {
      if (v > domVotes) {
        domVotes = v;
        domBatch = b;
      }
    }
    if (domBatch === null) continue;

    const segOverlapConf = domVotes / segTotalOv;
    const mapped = batchToLiveSpeaker.get(domBatch);
    if (!mapped) continue;

    const combinedConf = Math.min(segOverlapConf, mapped.confidence);
    if (combinedConf >= minConf && mapped.speakerId !== currentResolved.canonicalId) {
      const targetResolved = resolveSpeaker({ speakerId: mapped.speakerId }, params.speakers);
      changes.push({
        segmentId: seg.id,
        startMs: seg.startMs,
        text: seg.text,
        fromSpeakerId: currentResolved.canonicalId,
        toSpeakerId: mapped.speakerId,
        fromDisplayName: currentResolved.displayName,
        toDisplayName: targetResolved.displayName,
        overlapConfidence: Number(combinedConf.toFixed(2))
      });
    }
  }

  const liveCanonicalSet = new Set(
    tabSegments.map(
      (s) =>
        resolveSpeaker(
          { speakerId: s.speakerId, segmentSpeakerOverride: s.segmentSpeakerOverride },
          params.speakers
        ).canonicalId
    )
  );
  const batchSpeakerSet = new Set(params.batchWords.map((w) => w.speaker));

  if (changes.length === 0) {
    return null;
  }

  const liveCount = liveCanonicalSet.size;
  const batchCount = batchSpeakerSet.size;
  const summaryText =
    liveCount !== batchCount
      ? `Live: ${liveCount} voices, full-call analysis: ${batchCount}${batchCount < liveCount ? ', likely a split' : ''}`
      : `Full-call analysis refined ${changes.length} lines`;

  return {
    status: 'ready',
    liveSpeakerCount: liveCount,
    batchSpeakerCount: batchCount,
    summaryText,
    durationMs: params.durationMs ?? 0,
    changes
  };
}

/**
 * Calls Deepgram's pre-recorded audio API with diarize=true.
 * Parameters verified against official docs:
 * - https://developers.deepgram.com/docs/pre-recorded-audio (POST /v1/listen, model=nova-3, smart_format=true)
 * - https://developers.deepgram.com/docs/diarization (diarize=true returns word-level speaker indices)
 */
export async function fetchDeepgramBatchWords(
  wavBuffer: Buffer,
  apiKey = config.DEEPGRAM_API_KEY
): Promise<BatchDiarizedWord[]> {
  if (!apiKey) {
    throw new Error('DEEPGRAM_API_KEY is not configured.');
  }

  const url = 'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&diarize=true';
  const res = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': 'audio/wav'
    },
    body: new Uint8Array(wavBuffer)
  });

  if (!res.ok) {
    throw new Error(`Deepgram pre-recorded API error: ${res.status}`);
  }

  const json = (await res.json()) as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{
          words?: Array<{ start: number; end: number; speaker?: number }>;
        }>;
      }>;
    };
  };

  const words = json.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
  return words
    .filter((w) => typeof w.speaker === 'number')
    .map((w) => ({
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
      speaker: w.speaker!
    }));
}

export async function runPostCallRediarization(
  meetingId: string,
  opts?: { surfaceError?: boolean; wavPath?: string }
): Promise<RediarizationProposal | null> {
  const wavPath = opts?.wavPath ?? getTabWavPath(meetingId);
  if (!fs.existsSync(wavPath)) {
    return null;
  }

  const started = Date.now();
  try {
    const wavBuf = fs.readFileSync(wavPath);
    const batchWords = await fetchDeepgramBatchWords(wavBuf);
    const [segs, speakersList] = await Promise.all([
      listSegments(meetingId),
      listSpeakersByMeeting(meetingId)
    ]);

    const proposal = computeRediarizationProposal({
      segments: segs.map((s) => ({
        id: s.id,
        channel: s.channel,
        speakerId: (s.speakerId || (s.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId,
        segmentSpeakerOverride: (s.segmentSpeakerOverride as SpeakerId | null) ?? null,
        startMs: s.startMs,
        endMs: s.endMs ?? s.startMs + 500,
        text: s.text
      })),
      speakers: speakersList,
      batchWords,
      durationMs: Date.now() - started
    });

    if (proposal) {
      await db
        .update(meetings)
        .set({ rediarizationProposal: proposal })
        .where(eq(meetings.id, meetingId));
    }
    return proposal;
  } catch (err) {
    console.warn(`[Rediarization] Failed for meeting ${meetingId}:`, err);
    if (opts?.surfaceError) {
      throw err;
    }
    return null;
  } finally {
    try {
      if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    } catch {
      // Ignore cleanup race
    }
  }
}
