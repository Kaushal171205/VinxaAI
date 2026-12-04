import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { indexMeetingChunks } from '../rag/askService.js';

/**
 * Backfills 'notes' (and 'transcript') chunks for existing meetings that have
 * saved notes but no kind='notes' chunks yet.
 */
export async function backfillNotesChunks(): Promise<{ processed: number; totalChunks: number }> {
  const rows = await db.execute(sql`
    SELECT n.meeting_id AS "meetingId"
    FROM notes n
    WHERE NOT EXISTS (
      SELECT 1 FROM chunks c
      WHERE c.meeting_id = n.meeting_id AND c.kind = 'notes'
    )
    ORDER BY n.generated_at DESC
  `);

  const list = rows as unknown as Array<{ meetingId: string }>;
  let processed = 0;
  let totalChunks = 0;

  for (const row of list) {
    const count = await indexMeetingChunks(String(row.meetingId));
    processed++;
    totalChunks += count;
  }

  return { processed, totalChunks };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backfillNotesChunks()
    .then((res) => {
      console.log('Backfill complete:', res);
      return db.$client.end();
    })
    .catch((err) => {
      console.error('Backfill failed:', err);
      process.exit(1);
    });
}
