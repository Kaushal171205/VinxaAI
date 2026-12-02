import { eq, asc, and } from 'drizzle-orm';
import { db } from '../index.js';
import { segments, Segment, NewSegment } from '../schema.js';

export interface AppendSegmentParams {
  id?: string;
  meetingId: string;
  speaker: string;
  speakerId?: string;
  channel: 'mic' | 'tab';
  startMs: number;
  endMs?: number;
  text: string;
}

/**
 * Appends a final transcript segment to the database
 */
export async function appendSegment(params: AppendSegmentParams): Promise<Segment> {
  const [segment] = await db
    .insert(segments)
    .values({
      ...(params.id ? { id: params.id } : {}),
      meetingId: params.meetingId,
      speaker: params.speaker,
      speakerId: params.speakerId ?? null,
      channel: params.channel,
      startMs: params.startMs,
      endMs: params.endMs ?? null,
      text: params.text
    })
    .returning();

  return segment;
}

/**
 * Lists all segments for a meeting in chronological order
 */
export async function listSegments(meetingId: string): Promise<Segment[]> {
  return await db
    .select()
    .from(segments)
    .where(eq(segments.meetingId, meetingId))
    .orderBy(asc(segments.startMs));
}

/**
 * Renames all segments with a given speaker name in a meeting
 */
export async function renameSpeakerInSegments(
  meetingId: string,
  oldSpeaker: string,
  newSpeaker: string
): Promise<void> {
  await db
    .update(segments)
    .set({ speaker: newSpeaker })
    .where(and(eq(segments.meetingId, meetingId), eq(segments.speaker, oldSpeaker)));
}
