import { eq, asc } from 'drizzle-orm';
import { db } from '../index.js';
import { chunks, ChunkRecord, NewChunkRecord } from '../schema.js';

export interface InsertChunkParams {
  id?: string;
  meetingId: string;
  startMs: number;
  endMs: number;
  text: string;
  kind?: 'transcript' | 'notes';
  speakers?: string[];
  embedding?: number[];
}

/**
 * Inserts vector chunks for RAG
 */
export async function insertChunks(items: InsertChunkParams[]): Promise<ChunkRecord[]> {
  if (items.length === 0) return [];

  const values: NewChunkRecord[] = items.map((c) => ({
    ...(c.id ? { id: c.id } : {}),
    meetingId: c.meetingId,
    startMs: c.startMs,
    endMs: c.endMs,
    text: c.text,
    kind: c.kind ?? 'transcript',
    speakers: c.speakers ?? [],
    embedding: c.embedding ?? null
  }));

  return await db.insert(chunks).values(values).returning();
}

export async function replaceMeetingChunks(
  meetingId: string,
  items: InsertChunkParams[]
): Promise<ChunkRecord[]> {
  await db.delete(chunks).where(eq(chunks.meetingId, meetingId));
  return insertChunks(items);
}

/**
 * Lists chunks for a meeting
 */
export async function listChunks(meetingId: string): Promise<ChunkRecord[]> {
  return await db
    .select()
    .from(chunks)
    .where(eq(chunks.meetingId, meetingId))
    .orderBy(asc(chunks.startMs));
}
