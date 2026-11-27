import { eq } from 'drizzle-orm';
import { db } from '../index.js';
import { notes, Meeting } from '../schema.js';
import { getMeetingByShareToken } from './meetings.js';
import type { Notes } from '@wrapup/shared';

/**
 * Saves or updates final notes for a meeting
 */
export async function saveNotes(meetingId: string, notesData: Notes): Promise<void> {
  await db
    .insert(notes)
    .values({
      meetingId,
      json: notesData,
      generatedAt: new Date()
    })
    .onConflictDoUpdate({
      target: notes.meetingId,
      set: {
        json: notesData,
        generatedAt: new Date()
      }
    });
}

/**
 * Retrieves notes for a meeting by meetingId
 */
export async function getNotes(meetingId: string): Promise<Notes | null> {
  const [record] = await db.select().from(notes).where(eq(notes.meetingId, meetingId)).limit(1);
  return record ? (record.json as Notes) : null;
}

/**
 * Retrieves meeting and notes using a valid public share token
 */
export async function getNotesByShareToken(
  shareToken: string
): Promise<{ meeting: Meeting; notes: Notes | null } | null> {
  const meeting = await getMeetingByShareToken(shareToken);
  if (!meeting) return null;

  const notesData = await getNotes(meeting.id);
  return {
    meeting,
    notes: notesData
  };
}
