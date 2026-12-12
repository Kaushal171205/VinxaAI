import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../index.js';
import { BotParticipantMeta, botSessions, BotSessionRecord } from '../schema.js';

const ACTIVE_STATUSES = ['joining', 'waiting_admission', 'joined', 'reconnecting'];

export async function countActiveBotsForOwner(ownerTokenHash: string): Promise<number> {
  const rows = await db
    .select({ id: botSessions.id })
    .from(botSessions)
    .where(
      and(
        eq(botSessions.ownerTokenHash, ownerTokenHash),
        inArray(botSessions.status, ACTIVE_STATUSES)
      )
    );
  return rows.length;
}

export async function findActiveBotForOwnerAndUrl(
  ownerTokenHash: string,
  meetUrl: string
): Promise<BotSessionRecord | null> {
  const [row] = await db
    .select()
    .from(botSessions)
    .where(
      and(
        eq(botSessions.ownerTokenHash, ownerTokenHash),
        eq(botSessions.meetUrl, meetUrl),
        inArray(botSessions.status, ACTIVE_STATUSES)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function createBotSession(params: {
  id?: string;
  meetingId: string;
  ownerTokenHash: string;
  meetUrl: string;
  botName?: string;
  profileKey?: string | null;
}): Promise<BotSessionRecord> {
  const [row] = await db
    .insert(botSessions)
    .values({
      ...(params.id ? { id: params.id } : {}),
      meetingId: params.meetingId,
      ownerTokenHash: params.ownerTokenHash,
      meetUrl: params.meetUrl,
      botName: params.botName || 'Vinxa AI Notetaker',
      profileKey: params.profileKey ?? null,
      status: 'joining'
    })
    .returning();
  return row;
}

export async function getBotSessionById(id: string): Promise<BotSessionRecord | null> {
  const [row] = await db.select().from(botSessions).where(eq(botSessions.id, id)).limit(1);
  return row ?? null;
}

export async function updateBotSession(
  id: string,
  patch: {
    status?: string;
    audioConfirmed?: boolean;
    errorCode?: string | null;
    errorMessage?: string | null;
    participantsMeta?: BotParticipantMeta[];
    joinedAt?: Date | null;
    endedAt?: Date | null;
  }
): Promise<BotSessionRecord | null> {
  const updates: Partial<typeof botSessions.$inferInsert> = {
    updatedAt: new Date()
  };
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.audioConfirmed !== undefined) updates.audioConfirmed = patch.audioConfirmed;
  if (patch.errorCode !== undefined) updates.errorCode = patch.errorCode;
  if (patch.errorMessage !== undefined) updates.errorMessage = patch.errorMessage;
  if (patch.participantsMeta !== undefined) updates.participantsMeta = patch.participantsMeta;
  if (patch.joinedAt !== undefined) updates.joinedAt = patch.joinedAt;
  if (patch.endedAt !== undefined) updates.endedAt = patch.endedAt;

  const [updated] = await db
    .update(botSessions)
    .set(updates)
    .where(eq(botSessions.id, id))
    .returning();
  return updated ?? null;
}

export async function listBotsForOwner(
  ownerTokenHash: string,
  limit = 20
): Promise<BotSessionRecord[]> {
  return await db
    .select()
    .from(botSessions)
    .where(eq(botSessions.ownerTokenHash, ownerTokenHash))
    .orderBy(desc(botSessions.createdAt))
    .limit(limit);
}

export async function sweepStaleBotSessions(opts?: {
  startup?: boolean;
  joiningTimeoutMs?: number;
  waitingTimeoutMs?: number;
  reconnectingTimeoutMs?: number;
}): Promise<number> {
  const now = Date.now();
  const active = await db
    .select()
    .from(botSessions)
    .where(inArray(botSessions.status, ACTIVE_STATUSES));

  let swept = 0;
  for (const row of active) {
    const ageMs = now - row.updatedAt.getTime();
    const shouldFail =
      opts?.startup ||
      (row.status === 'joining' && ageMs > (opts?.joiningTimeoutMs ?? 60_000)) ||
      (row.status === 'waiting_admission' && ageMs > (opts?.waitingTimeoutMs ?? 150_000)) ||
      (row.status === 'reconnecting' && ageMs > (opts?.reconnectingTimeoutMs ?? 60_000));

    if (shouldFail) {
      await updateBotSession(row.id, {
        status: 'failed',
        errorCode: opts?.startup ? 'SERVICE_RESTARTED' : 'WATCHDOG_TIMEOUT',
        errorMessage: opts?.startup
          ? 'Bot session interrupted by service restart.'
          : 'Bot session timed out and was cleaned up.',
        endedAt: new Date()
      });
      swept += 1;
    }
  }
  return swept;
}

export async function listBotsByMeetingIds(meetingIds: string[]): Promise<BotSessionRecord[]> {
  if (meetingIds.length === 0) return [];
  return await db
    .select()
    .from(botSessions)
    .where(inArray(botSessions.meetingId, meetingIds))
    .orderBy(desc(botSessions.createdAt));
}
