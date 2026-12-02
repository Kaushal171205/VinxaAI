import { eq, desc, and, isNull } from 'drizzle-orm';
import { SpeakerEdit, SpeakerEditPayload, SpeakerEditType } from '@wrapup/shared';
import { db } from '../index.js';
import { speakerEdits } from '../schema.js';

export type DbOrTx = Pick<typeof db, 'select' | 'insert' | 'update'>;

function toSpeakerEdit(row: typeof speakerEdits.$inferSelect): SpeakerEdit {
  return {
    id: row.id,
    meetingId: row.meetingId,
    at: row.at.toISOString(),
    type: row.type as SpeakerEditType,
    payload: row.payload as SpeakerEditPayload,
    ...(row.undoneBy ? { undoneBy: row.undoneBy } : {})
  };
}

export async function appendSpeakerEdit(
  executor: DbOrTx,
  params: {
    meetingId: string;
    type: SpeakerEditType;
    payload: SpeakerEditPayload;
  }
): Promise<SpeakerEdit> {
  const [inserted] = await executor
    .insert(speakerEdits)
    .values({
      meetingId: params.meetingId,
      type: params.type,
      payload: params.payload
    })
    .returning();

  return toSpeakerEdit(inserted);
}

export async function listSpeakerEdits(meetingId: string): Promise<SpeakerEdit[]> {
  const rows = await db
    .select()
    .from(speakerEdits)
    .where(eq(speakerEdits.meetingId, meetingId))
    .orderBy(desc(speakerEdits.at));

  return rows.map(toSpeakerEdit);
}

export async function getLatestUndoableEdit(
  executor: DbOrTx,
  meetingId: string
): Promise<SpeakerEdit | null> {
  const [row] = await executor
    .select()
    .from(speakerEdits)
    .where(and(eq(speakerEdits.meetingId, meetingId), isNull(speakerEdits.undoneBy)))
    .orderBy(desc(speakerEdits.at))
    .limit(1);

  return row ? toSpeakerEdit(row) : null;
}

export async function markEditUndone(
  executor: DbOrTx,
  editId: string,
  undoneBy: string
): Promise<void> {
  await executor
    .update(speakerEdits)
    .set({ undoneBy })
    .where(eq(speakerEdits.id, editId));
}
