import { eq, asc } from 'drizzle-orm';
import { db } from '../index.js';
import { actionItems, ActionItemRecord, NewActionItemRecord } from '../schema.js';

export interface SaveActionItemParams {
  id?: string;
  task: string;
  owner?: string | null;
  due?: string | null;
  atMs: number;
  quote?: string | null;
  pushedTo?: string | null;
  externalId?: string | null;
}

/**
 * Saves action items for a meeting
 */
export async function saveActionItems(
  meetingId: string,
  items: SaveActionItemParams[]
): Promise<ActionItemRecord[]> {
  if (items.length === 0) return [];

  const values: NewActionItemRecord[] = items.map((item) => ({
    ...(item.id ? { id: item.id } : {}),
    meetingId,
    task: item.task,
    owner: item.owner ?? null,
    due: item.due ?? null,
    atMs: item.atMs,
    quote: item.quote ?? null,
    pushedTo: item.pushedTo ?? null,
    externalId: item.externalId ?? null
  }));

  return await db.insert(actionItems).values(values).returning();
}

/**
 * Lists all action items for a meeting
 */
export async function listActionItems(meetingId: string): Promise<ActionItemRecord[]> {
  return await db
    .select()
    .from(actionItems)
    .where(eq(actionItems.meetingId, meetingId))
    .orderBy(asc(actionItems.atMs));
}
