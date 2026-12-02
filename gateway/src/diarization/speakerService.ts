import {
  SpeakerId,
  SpeakerRecord,
  SpeakerEdit,
  SpeakerState,
  SpeakerIdSchema,
  applyEdit,
  undoEdit,
  wouldCreateAliasCycle
} from '@wrapup/shared';
import { eq, and, gte, lte, inArray, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { meetings, segments, speakers } from '../db/schema.js';
import {
  appendSpeakerEdit,
  getLatestUndoableEdit,
  listSpeakerEdits,
  markEditUndone,
  DbOrTx
} from '../db/repos/speakerEdits.js';
import { sessionManager } from '../ws/sessionManager.js';

export type SpeakerErrorCode =
  | 'MEETING_NOT_FOUND'
  | 'SPEAKER_NOT_FOUND'
  | 'INVALID_SPEAKER_NAME'
  | 'SPEAKER_NAME_TAKEN'
  | 'MERGE_SELF'
  | 'MERGE_CYCLE'
  | 'MERGE_CHANNEL_MISMATCH'
  | 'NOT_MERGED'
  | 'INVALID_REASSIGN_TARGET'
  | 'NO_SEGMENTS_MATCHED'
  | 'NOTHING_TO_UNDO';

export class SpeakerServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: SpeakerErrorCode;

  constructor(statusCode: number, code: SpeakerErrorCode, message: string) {
    super(message);
    this.name = 'SpeakerServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sanitizeSpeakerName(rawName: string): string {
  // Strip ASCII control characters (0x00-0x1F, 0x7F)
  const stripped = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!stripped || stripped.length > 40) {
    throw new SpeakerServiceError(
      400,
      'INVALID_SPEAKER_NAME',
      'Speaker name must be between 1 and 40 characters.'
    );
  }
  if (/[<>]/.test(stripped)) {
    throw new SpeakerServiceError(
      400,
      'INVALID_SPEAKER_NAME',
      'Speaker name cannot contain HTML angle brackets (< or >).'
    );
  }
  return stripped;
}

async function loadSpeakersMapTx(
  tx: DbOrTx,
  meetingId: string
): Promise<Record<string, SpeakerRecord>> {
  const rows = await tx
    .select()
    .from(speakers)
    .where(eq(speakers.meetingId, meetingId))
    .orderBy(asc(speakers.firstSeenMs));

  const map: Record<string, SpeakerRecord> = {};
  for (const row of rows) {
    map[row.id] = {
      id: row.id as SpeakerId,
      firstSeenMs: row.firstSeenMs,
      color: String(row.colorIndex),
      displayName: row.displayName ?? null,
      aliasOf: (row.aliasOf as SpeakerId | null) ?? null
    };
  }
  return map;
}

async function assertMeetingExistsTx(tx: DbOrTx, meetingId: string): Promise<void> {
  const [m] = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .where(eq(meetings.id, meetingId))
    .limit(1);
  if (!m) {
    throw new SpeakerServiceError(404, 'MEETING_NOT_FOUND', 'Meeting not found.');
  }
}

async function persistSpeakerStateTx(
  tx: DbOrTx,
  meetingId: string,
  prev: Record<string, SpeakerRecord>,
  next: Record<string, SpeakerRecord>
): Promise<void> {
  for (const [id, rec] of Object.entries(next)) {
    const before = prev[id];
    if (
      !before ||
      before.displayName !== rec.displayName ||
      before.aliasOf !== rec.aliasOf
    ) {
      await tx
        .update(speakers)
        .set({
          displayName: rec.displayName,
          aliasOf: rec.aliasOf
        })
        .where(and(eq(speakers.meetingId, meetingId), eq(speakers.id, id)));
    }
  }
}

export async function getMeetingSpeakers(meetingId: string): Promise<SpeakerRecord[]> {
  return db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, meetingId);
    const map = await loadSpeakersMapTx(tx, meetingId);
    return Object.values(map);
  });
}

export async function renameMeetingSpeaker(params: {
  meetingId: string;
  speakerId: SpeakerId;
  name: string;
  force?: boolean;
}): Promise<{ speakers: SpeakerRecord[]; edit?: SpeakerEdit; noOp?: boolean }> {
  const cleanName = sanitizeSpeakerName(params.name);

  const result = await db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, params.meetingId);
    const speakerMap = await loadSpeakersMapTx(tx, params.meetingId);
    const target = speakerMap[params.speakerId];

    if (!target) {
      throw new SpeakerServiceError(
        404,
        'SPEAKER_NOT_FOUND',
        `Speaker ${params.speakerId} not found in this meeting.`
      );
    }

    if (target.displayName === cleanName) {
      return { speakers: Object.values(speakerMap), noOp: true };
    }

    if (!params.force) {
      const normalized = cleanName.toLowerCase();
      const duplicate = Object.values(speakerMap).find(
        (s) =>
          s.id !== params.speakerId &&
          s.aliasOf === null &&
          s.displayName?.trim().toLowerCase() === normalized
      );
      if (duplicate) {
        throw new SpeakerServiceError(
          409,
          'SPEAKER_NAME_TAKEN',
          `Another speaker (${duplicate.id}) is already named "${cleanName}". Use ?force=true or merge instead.`
        );
      }
    }

    const payload = {
      speakerId: params.speakerId,
      displayName: cleanName,
      prevDisplayName: target.displayName
    };

    const edit = await appendSpeakerEdit(tx, {
      meetingId: params.meetingId,
      type: 'rename',
      payload
    });

    const nextState = applyEdit({ speakers: speakerMap, segmentOverrides: {} }, edit);
    await persistSpeakerStateTx(tx, params.meetingId, speakerMap, nextState.speakers);

    return { speakers: Object.values(nextState.speakers), edit, noOp: false };
  });

  if (!result.noOp) {
    sessionManager.syncSpeakers(params.meetingId, result.speakers);
  }
  return result;
}

export async function mergeMeetingSpeakers(params: {
  meetingId: string;
  from: SpeakerId;
  into: SpeakerId;
  force?: boolean;
}): Promise<{ speakers: SpeakerRecord[]; edit: SpeakerEdit }> {
  if (params.from === params.into) {
    throw new SpeakerServiceError(400, 'MERGE_SELF', 'Cannot merge a speaker into themselves.');
  }

  const fromChannel = params.from.split(':')[0];
  const intoChannel = params.into.split(':')[0];
  if (fromChannel !== intoChannel && !params.force) {
    throw new SpeakerServiceError(
      400,
      'MERGE_CHANNEL_MISMATCH',
      `Cannot merge ${fromChannel} speaker into ${intoChannel} speaker without force=true.`
    );
  }

  const result = await db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, params.meetingId);
    const speakerMap = await loadSpeakersMapTx(tx, params.meetingId);
    const source = speakerMap[params.from];
    const target = speakerMap[params.into];

    if (!source || !target) {
      throw new SpeakerServiceError(
        404,
        'SPEAKER_NOT_FOUND',
        'Both source and target speakers must exist in this meeting.'
      );
    }

    if (wouldCreateAliasCycle(params.from, params.into, speakerMap)) {
      throw new SpeakerServiceError(
        400,
        'MERGE_CYCLE',
        `Merging ${params.from} into ${params.into} would create an alias cycle.`
      );
    }

    // Target's name wins; if only source has a name, carry it to target
    const shouldCarry = !target.displayName?.trim() && Boolean(source.displayName?.trim());
    const payload = {
      sourceId: params.from,
      targetId: params.into,
      prevAliasOf: source.aliasOf,
      ...(shouldCarry
        ? {
            prevTargetDisplayName: target.displayName,
            carriedDisplayName: source.displayName
          }
        : {})
    };

    const edit = await appendSpeakerEdit(tx, {
      meetingId: params.meetingId,
      type: 'merge',
      payload
    });

    const nextState = applyEdit({ speakers: speakerMap, segmentOverrides: {} }, edit);
    await persistSpeakerStateTx(tx, params.meetingId, speakerMap, nextState.speakers);

    return { speakers: Object.values(nextState.speakers), edit };
  });

  sessionManager.syncSpeakers(params.meetingId, result.speakers);
  return result;
}

export async function unmergeMeetingSpeaker(params: {
  meetingId: string;
  from: SpeakerId;
}): Promise<{ speakers: SpeakerRecord[]; edit: SpeakerEdit }> {
  const result = await db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, params.meetingId);
    const speakerMap = await loadSpeakersMapTx(tx, params.meetingId);
    const target = speakerMap[params.from];

    if (!target) {
      throw new SpeakerServiceError(404, 'SPEAKER_NOT_FOUND', `Speaker ${params.from} not found.`);
    }
    if (!target.aliasOf) {
      throw new SpeakerServiceError(400, 'NOT_MERGED', `Speaker ${params.from} is not merged.`);
    }

    const edit = await appendSpeakerEdit(tx, {
      meetingId: params.meetingId,
      type: 'unmerge',
      payload: { speakerId: params.from, prevAliasOf: target.aliasOf }
    });

    const nextState = applyEdit({ speakers: speakerMap, segmentOverrides: {} }, edit);
    await persistSpeakerStateTx(tx, params.meetingId, speakerMap, nextState.speakers);

    return { speakers: Object.values(nextState.speakers), edit };
  });

  sessionManager.syncSpeakers(params.meetingId, result.speakers);
  return result;
}

export async function reassignMeetingSegments(params: {
  meetingId: string;
  segmentIds?: string[];
  fromMs?: number;
  toMs?: number;
  sourceSpeakerId?: SpeakerId;
  toSpeakerId: SpeakerId;
}): Promise<{ speakers: SpeakerRecord[]; edit: SpeakerEdit; updatedSegmentIds: string[] }> {
  if (!SpeakerIdSchema.safeParse(params.toSpeakerId).success) {
    throw new SpeakerServiceError(400, 'INVALID_REASSIGN_TARGET', 'Invalid target speakerId.');
  }

  const result = await db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, params.meetingId);
    const speakerMap = await loadSpeakersMapTx(tx, params.meetingId);
    if (!speakerMap[params.toSpeakerId]) {
      throw new SpeakerServiceError(
        404,
        'SPEAKER_NOT_FOUND',
        `Target speaker ${params.toSpeakerId} not found.`
      );
    }

    let matchedRows: Array<{ id: string; segmentSpeakerOverride: string | null }> = [];
    if (params.segmentIds && params.segmentIds.length > 0) {
      matchedRows = await tx
        .select({ id: segments.id, segmentSpeakerOverride: segments.segmentSpeakerOverride })
        .from(segments)
        .where(and(eq(segments.meetingId, params.meetingId), inArray(segments.id, params.segmentIds)));
    } else if (
      typeof params.fromMs === 'number' &&
      typeof params.toMs === 'number' &&
      params.sourceSpeakerId
    ) {
      matchedRows = await tx
        .select({ id: segments.id, segmentSpeakerOverride: segments.segmentSpeakerOverride })
        .from(segments)
        .where(
          and(
            eq(segments.meetingId, params.meetingId),
            eq(segments.speakerId, params.sourceSpeakerId),
            gte(segments.startMs, params.fromMs),
            lte(segments.startMs, params.toMs)
          )
        );
    }

    if (matchedRows.length === 0) {
      throw new SpeakerServiceError(404, 'NO_SEGMENTS_MATCHED', 'No matching segments found.');
    }

    const prevOverrides: Record<string, SpeakerId | null> = {};
    const updatedSegmentIds: string[] = [];
    for (const row of matchedRows) {
      prevOverrides[row.id] = (row.segmentSpeakerOverride as SpeakerId | null) ?? null;
      updatedSegmentIds.push(row.id);
    }

    // Write segment_speaker_override ONLY; never mutate raw speaker_id
    await tx
      .update(segments)
      .set({ segmentSpeakerOverride: params.toSpeakerId })
      .where(and(eq(segments.meetingId, params.meetingId), inArray(segments.id, updatedSegmentIds)));

    const edit = await appendSpeakerEdit(tx, {
      meetingId: params.meetingId,
      type: 'reassign_lines',
      payload: {
        segmentIds: updatedSegmentIds,
        targetSpeakerId: params.toSpeakerId,
        prevOverrides
      }
    });

    const nextState = applyEdit({ speakers: speakerMap, segmentOverrides: prevOverrides }, edit);
    void nextState;

    return { speakers: Object.values(speakerMap), edit, updatedSegmentIds };
  });

  sessionManager.syncSpeakers(params.meetingId, result.speakers);
  return result;
}

export async function undoLastSpeakerEdit(
  meetingId: string
): Promise<{ speakers: SpeakerRecord[]; undoneEdit: SpeakerEdit }> {
  const result = await db.transaction(async (tx) => {
    await assertMeetingExistsTx(tx, meetingId);
    const latest = await getLatestUndoableEdit(tx, meetingId);
    if (!latest) {
      throw new SpeakerServiceError(400, 'NOTHING_TO_UNDO', 'No speaker edits left to undo.');
    }

    const speakerMap = await loadSpeakersMapTx(tx, meetingId);
    const nextState: SpeakerState = undoEdit({ speakers: speakerMap, segmentOverrides: {} }, latest);

    await persistSpeakerStateTx(tx, meetingId, speakerMap, nextState.speakers);

    if (latest.type === 'reassign_lines') {
      const payload = latest.payload as {
        segmentIds: string[];
        prevOverrides?: Record<string, SpeakerId | null>;
      };
      for (const segId of payload.segmentIds) {
        const prevOverride = payload.prevOverrides?.[segId] ?? null;
        await tx
          .update(segments)
          .set({ segmentSpeakerOverride: prevOverride })
          .where(and(eq(segments.meetingId, meetingId), eq(segments.id, segId)));
      }
    }

    // Mark the edit undone (self-referencing marker or audit row)
    await markEditUndone(tx, latest.id, latest.id);

    return { speakers: Object.values(nextState.speakers), undoneEdit: latest };
  });

  sessionManager.syncSpeakers(meetingId, result.speakers);
  return result;
}

export async function getMeetingSpeakerEdits(meetingId: string): Promise<SpeakerEdit[]> {
  return listSpeakerEdits(meetingId);
}
