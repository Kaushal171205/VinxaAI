import { eq, asc } from 'drizzle-orm';
import { db } from '../index.js';
import { moments, MomentRecord, NewMomentRecord } from '../schema.js';

export interface AddMomentParams {
  id?: string;
  meetingId: string;
  atMs: number;
  label: string;
}

/**
 * Adds a live moment/bookmark during a meeting
 */
export async function addMoment(params: AddMomentParams): Promise<MomentRecord> {
  const [moment] = await db
    .insert(moments)
    .values({
      ...(params.id ? { id: params.id } : {}),
      meetingId: params.meetingId,
      atMs: params.atMs,
      label: params.label
    })
    .returning();

  return moment;
}

/**
 * Lists all bookmarked moments for a meeting
 */
export async function listMoments(meetingId: string): Promise<MomentRecord[]> {
  return await db
    .select()
    .from(moments)
    .where(eq(moments.meetingId, meetingId))
    .orderBy(asc(moments.atMs));
}
