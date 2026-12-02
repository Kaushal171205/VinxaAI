import { eq, asc } from 'drizzle-orm';
import { SpeakerId, SpeakerRecord } from '@wrapup/shared';
import { db } from '../index.js';
import { speakers } from '../schema.js';

/**
 * Inserts or updates a speaker record for a meeting.
 */
export async function upsertSpeaker(
  meetingId: string,
  speaker: SpeakerRecord
): Promise<void> {
  const colorIndex = Number.parseInt(speaker.color, 10);
  await db
    .insert(speakers)
    .values({
      meetingId,
      id: speaker.id,
      firstSeenMs: speaker.firstSeenMs,
      colorIndex: Number.isFinite(colorIndex) ? colorIndex : 0,
      displayName: speaker.displayName,
      aliasOf: speaker.aliasOf
    })
    .onConflictDoUpdate({
      target: [speakers.meetingId, speakers.id],
      set: {
        displayName: speaker.displayName,
        aliasOf: speaker.aliasOf
      }
    });
}

/**
 * Lists all speakers for a meeting ordered by firstSeenMs ascending.
 */
export async function listSpeakersByMeeting(meetingId: string): Promise<SpeakerRecord[]> {
  const rows = await db
    .select()
    .from(speakers)
    .where(eq(speakers.meetingId, meetingId))
    .orderBy(asc(speakers.firstSeenMs));

  return rows.map((row) => ({
    id: row.id as SpeakerId,
    firstSeenMs: row.firstSeenMs,
    color: String(row.colorIndex),
    displayName: row.displayName ?? null,
    aliasOf: (row.aliasOf as SpeakerId | null) ?? null
  }));
}
