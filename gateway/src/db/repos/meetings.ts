import { eq, and, gt, or, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { db } from '../index.js';
import { meetings, Meeting, NewMeeting } from '../schema.js';

export interface CreateMeetingParams {
  id?: string;
  title?: string;
  ownerTokenHash: string;
  language?: string;
  roster?: string[];
}

/**
 * Creates a new meeting record
 */
export async function createMeeting(params: CreateMeetingParams): Promise<Meeting> {
  const [meeting] = await db
    .insert(meetings)
    .values({
      ...(params.id ? { id: params.id } : {}),
      title: params.title || 'Untitled Meeting',
      ownerTokenHash: params.ownerTokenHash,
      language: params.language || 'en',
      roster: params.roster ?? [],
      status: 'recording'
    })
    .returning();

  return meeting;
}

/**
 * Retrieves a meeting by ID
 */
export async function getMeetingById(id: string): Promise<Meeting | null> {
  const [meeting] = await db.select().from(meetings).where(eq(meetings.id, id)).limit(1);
  return meeting || null;
}

/**
 * Retrieves a meeting by its public share token (verifying expiration)
 */
export async function getMeetingByShareToken(shareToken: string): Promise<Meeting | null> {
  const now = new Date();
  const [meeting] = await db
    .select()
    .from(meetings)
    .where(
      and(
        eq(meetings.shareToken, shareToken),
        or(isNull(meetings.shareExpiresAt), gt(meetings.shareExpiresAt, now))
      )
    )
    .limit(1);

  return meeting || null;
}

/**
 * Creates a 24-character nanoid share token for read-only access
 */
export async function createShareToken(meetingId: string, expiresInDays?: number): Promise<string> {
  const token = nanoid(24);
  const shareExpiresAt = expiresInDays
    ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const [updated] = await db
    .update(meetings)
    .set({
      shareToken: token,
      shareExpiresAt
    })
    .where(eq(meetings.id, meetingId))
    .returning();

  if (!updated) {
    throw new Error(`Meeting not found for id: ${meetingId}`);
  }

  return token;
}

/**
 * Revokes a meeting's share token
 */
export async function revokeShareToken(meetingId: string): Promise<void> {
  await db
    .update(meetings)
    .set({
      shareToken: null,
      shareExpiresAt: null
    })
    .where(eq(meetings.id, meetingId));
}

/**
 * Updates meeting status (e.g. 'completed', 'processing') and optional endedAt timestamp
 */
export async function updateMeetingStatus(
  meetingId: string,
  status: string,
  endedAt?: Date
): Promise<Meeting> {
  const [updated] = await db
    .update(meetings)
    .set({
      status,
      ...(endedAt ? { endedAt } : {})
    })
    .where(eq(meetings.id, meetingId))
    .returning();

  if (!updated) {
    throw new Error(`Meeting not found for id: ${meetingId}`);
  }

  return updated;
}

/**
 * Updates the running summary jsonb
 */
export async function updateRunningSummary(meetingId: string, summary: unknown): Promise<void> {
  await db
    .update(meetings)
    .set({ runningSummary: summary })
    .where(eq(meetings.id, meetingId));
}
