import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { client } from '../src/db/index.js';
import { config } from '../src/config.js';
import {
  createMeeting,
  appendSegment,
  saveNotes,
  createShareToken,
  addMoment,
  saveActionItems,
  insertChunks
} from '../src/db/repos/index.js';
import type { Notes } from '@wrapup/shared';

async function seed() {
  console.log('='.repeat(70));
  console.log(' WrapUp Database Seeder');
  console.log('='.repeat(70));

  try {
    // Check connection first
    await client`SELECT 1`;
  } catch (connErr) {
    console.error('\n[Database Connection Error]: Could not connect to PostgreSQL at DATABASE_URL.');
    console.error('Make sure PostgreSQL is running (e.g. docker run -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres) or provide a Neon/Supabase DATABASE_URL in .env');
    console.error(`Details: ${(connErr as Error).message}\n`);
    process.exit(1);
  }

  console.log('PostgreSQL connection verified. Seeding sample meeting...');

  // 1. Create meeting
  const ownerToken = 'user_token_' + crypto.randomBytes(8).toString('hex');
  const ownerTokenHash = crypto.createHash('sha256').update(ownerToken).digest('hex');

  const meeting = await createMeeting({
    title: 'WrapUp Architecture & Sprint Planning',
    ownerTokenHash,
    language: 'en'
  });
  console.log(`✓ Created meeting: ${meeting.id} ("${meeting.title}")`);

  // 2. Append segments
  const seg1 = await appendSegment({
    meetingId: meeting.id,
    speaker: 'Alex (Lead)',
    channel: 'mic',
    startMs: 0,
    endMs: 3500,
    text: "Let's align on our data layer architecture and finalize the database schema."
  });
  console.log(`✓ Appended segment 1 (${seg1.channel}): "${seg1.text.slice(0, 40)}..."`);

  const seg2 = await appendSegment({
    meetingId: meeting.id,
    speaker: 'Sarah (Backend)',
    channel: 'tab',
    startMs: 3800,
    endMs: 8200,
    text: "We chose Drizzle ORM with Postgres and pgvector for our chunk embeddings."
  });
  console.log(`✓ Appended segment 2 (${seg2.channel}): "${seg2.text.slice(0, 40)}..."`);

  const seg3 = await appendSegment({
    meetingId: meeting.id,
    speaker: 'Alex (Lead)',
    channel: 'mic',
    startMs: 8500,
    endMs: 12000,
    text: "Agreed. 24-character nanoid share tokens will protect read-only meeting links."
  });
  console.log(`✓ Appended segment 3 (${seg3.channel}): "${seg3.text.slice(0, 40)}..."`);

  // 3. Add moments
  await addMoment({
    meetingId: meeting.id,
    atMs: 4000,
    label: 'Decision: Drizzle ORM + pgvector'
  });
  await addMoment({
    meetingId: meeting.id,
    atMs: 9000,
    label: 'Decision: 24-char nanoid share tokens'
  });
  console.log('✓ Added 2 bookmarked moments');

  // 4. Save structured notes
  const notesData: Notes = {
    title: 'WrapUp Architecture & Sprint Planning',
    summary: 'The team finalized the data layer using Drizzle ORM, Fastify, and PostgreSQL with pgvector for future RAG queries. Read-only links will use 24-char nanoid share tokens.',
    keyPoints: [
      'Strict TypeScript and Zod across all workspaces',
      'Dual audio channels (mic + tab) isolated throughout capture and DB storage',
      'pgvector 1536-dimension embeddings enabled for meeting chunks'
    ],
    decisions: [
      {
        text: 'Adopt Drizzle ORM for schema and migrations',
        atMs: 4000,
        quote: 'We chose Drizzle ORM with Postgres and pgvector'
      },
      {
        text: 'Use 24-character nanoid share tokens for read-only access',
        atMs: 9000,
        quote: '24-character nanoid share tokens will protect read-only meeting links'
      }
    ],
    actionItems: [
      {
        task: 'Implement database repositories and migration scripts',
        owner: 'Sarah',
        due: 'End of Day',
        atMs: 10000,
        quote: 'Sarah will finalize the repository layer'
      }
    ],
    openQuestions: ['Should we support meeting expiration timestamps on share links?']
  };

  await saveNotes(meeting.id, notesData);
  console.log('✓ Saved structured notes (validated against NotesSchema)');

  // 5. Create 24-character share token
  const shareToken = await createShareToken(meeting.id, 7);
  console.log(`✓ Generated 24-char share token: ${shareToken} (Length: ${shareToken.length})`);

  // 6. Save action items
  await saveActionItems(meeting.id, [
    {
      task: 'Implement database repositories and migration scripts',
      owner: 'Sarah',
      due: 'End of Day',
      atMs: 10000,
      quote: 'Sarah will finalize the repository layer'
    }
  ]);
  console.log('✓ Saved action items');

  // 7. Insert vector chunks
  await insertChunks([
    {
      meetingId: meeting.id,
      startMs: 0,
      endMs: 12000,
      text: 'WrapUp Architecture Sprint Discussion summary chunk',
      embedding: new Array(1536).fill(0.01)
    }
  ]);
  console.log('✓ Inserted sample vector chunk (1536 dims)');

  console.log('='.repeat(70));
  console.log(' Seed completed successfully!');
  console.log(` Meeting ID:   ${meeting.id}`);
  console.log(` Share Token:  ${shareToken}`);
  console.log(` Share Link:   http://localhost:3000/share/${shareToken}`);
  console.log('='.repeat(70));

  await client.end();
}

seed().catch(async (err) => {
  console.error('\nSeed failed:', err);
  await client.end().catch(() => {});
  process.exit(1);
});
